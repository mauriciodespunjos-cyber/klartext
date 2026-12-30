package app.klartext;

import android.content.Context;
import android.content.Intent;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.AudioRecordingConfiguration;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;
import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.concurrent.LinkedBlockingQueue;

/**
 * Escucha una intervención del alumno, también con la pantalla bloqueada.
 *
 * La app graba ella misma el micrófono (permitido con la pantalla bloqueada gracias a CallService),
 * detecta cuándo empiezas y terminas de hablar, y le pasa ese audio al reconocimiento de Android.
 * Si el reconocimiento no responde, entrega el audio (WAV) para que lo transcriba la IA.
 *
 * Eventos: start, partial{text}, final{text,conf}, audio{wav}, error{code}. Uno de los tres últimos cierra la escucha.
 */
class SpeechEngine {
    interface Sink { void send(JSONObject o); }
    private static final String TAG = "Klartext";
    private static final int RATE = 16000, FRAME = 320, FRAME_MS = 20;
    private static final byte[] EOF = new byte[0];

    private final Context ctx;
    private final Sink sink;
    private final Handler main = new Handler(Looper.getMainLooper());
    private Session cur;
    private float floor = 120;      // ruido de fondo aprendido; se conserva entre frases
    private int pipeFails;          // veces que el reconocimiento no aceptó nuestro audio
    volatile byte[] debugPcm;       // solo compilación de prueba: sustituye lo que oye el micrófono
    volatile String debugInfo = "";

    SpeechEngine(Context c, Sink s) { ctx = c; sink = s; }

    void listen(int id, int silenceMs, int endMs, boolean canTranscribe) {
        abort();
        boolean available = SpeechRecognizer.isRecognitionAvailable(ctx);
        boolean pipe = available && Build.VERSION.SDK_INT >= 33 && pipeFails < 2;
        boolean screenOn = ctx.getSystemService(PowerManager.class).isInteractive();
        cur = new Session(id, silenceMs, endMs, canTranscribe, pipe);
        // Sin forma de pasarle audio: el reconocimiento abre el micrófono (vale con la pantalla encendida).
        if (!pipe && available && (screenOn || !canTranscribe) && debugPcm == null) cur.direct();
        else if (!pipe && !canTranscribe) cur.error("start-failed");
        else cur.startCapture();
    }
    void stop() { if (cur != null) cur.stopRequested = true; if (cur != null && cur.rec != null && cur.isDirect) cur.rec.sr.stopListening(); }
    void abort() { if (cur != null) { cur.close(); cur = null; } }
    /** La IA sí entendió un audio que el reconocimiento dio por vacío: probablemente ignora nuestro audio. */
    void missed() { pipeFails++; }

    private class Session {
        final int id, silenceMs, endMs; final boolean canTranscribe, pipe;
        volatile boolean closed, stopRequested;
        volatile int quietMs;
        boolean isDirect, ended;
        volatile Rec rec;
        String acc = "", failCode;
        byte[] utterance; int voicedMs;

        Session(int id, int silenceMs, int endMs, boolean canTranscribe, boolean pipe) {
            this.id = id; this.silenceMs = silenceMs; this.endMs = endMs; this.canTranscribe = canTranscribe; this.pipe = pipe;
        }

        void emit(String type, Object... kv) {
            try {
                JSONObject o = new JSONObject().put("type", type).put("id", id);
                for (int i = 0; i < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]);
                sink.send(o);
            } catch (org.json.JSONException ignored) { }
        }
        void close() { closed = true; if (rec != null) { rec.release(); rec = null; } }
        void end(String type, Object... kv) { if (closed) return; close(); if (cur == this) cur = null; emit(type, kv); }
        void error(String code) { end("error", "code", code); }

        // ---------- micrófono propio ----------
        void startCapture() { new Thread(this::capture, "klartext-mic").start(); }

        private void capture() {
            android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_AUDIO);
            AudioRecord ar = null;
            try {
                int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                ar = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, RATE));
                if (ar.getState() != AudioRecord.STATE_INITIALIZED) { main.post(() -> error("audio-capture")); return; }
                ar.startRecording();
                if (ar.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) { main.post(() -> error("audio-capture")); return; }
                main.post(() -> { if (!closed) emit("start"); });
                loop(ar);
            } catch (SecurityException e) {
                main.post(() -> error("not-allowed"));
            } catch (RuntimeException e) {
                Log.e(TAG, "mic", e);
                main.post(() -> error("audio-capture"));
            } finally {
                if (ar != null) { try { ar.stop(); } catch (IllegalStateException ignored) { } ar.release(); }
            }
        }

        private void loop(AudioRecord ar) {
            short[] f = new short[FRAME];
            ArrayDeque<byte[]> pre = new ArrayDeque<>();          // medio segundo anterior a la voz
            ByteArrayOutputStream utt = new ByteArrayOutputStream();
            boolean speech = false;
            int hits = 0, elapsed = 0, voiced = 0, dbgPos = 0;    // hits: tramas con voz recientes (bits)
            while (!closed) {
                int got = 0;
                while (got < FRAME) {
                    int n = ar.read(f, got, FRAME - got);
                    if (n <= 0) { main.post(() -> error("audio-capture")); return; }
                    got += n;
                }
                elapsed += FRAME_MS;
                byte[] dbg = BuildConfig.DEBUG ? debugPcm : null;
                if (dbg != null) {
                    for (int i = 0; i < FRAME; i++, dbgPos += 2) f[i] = dbgPos + 1 < dbg.length ? (short) ((dbg[dbgPos] & 0xff) | dbg[dbgPos + 1] << 8) : 0;
                }
                if (BuildConfig.DEBUG && elapsed % 500 == 0) {
                    String silenced = "?";
                    if (Build.VERSION.SDK_INT >= 29) { AudioRecordingConfiguration c = ar.getActiveRecordingConfiguration(); if (c != null) silenced = "" + c.isClientSilenced(); }
                    debugInfo = "ms=" + elapsed + " silenced=" + silenced;
                }
                double sum = 0;
                for (short s : f) sum += (double) s * s;
                float rms = (float) Math.sqrt(sum / FRAME);
                boolean loud = rms > Math.max(180, floor * 2.8f);
                // El suelo de ruido baja rápido y sube despacio (más despacio mientras hablas).
                floor = rms < floor ? floor * 0.9f + rms * 0.1f : Math.min(2500, floor * (speech ? 1.001f : 1.003f));
                floor = Math.max(20, floor);

                byte[] b = new byte[FRAME * 2];
                ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(f);
                if (!speech) {
                    pre.add(b); if (pre.size() > 25) pre.poll();
                    hits = (hits << 1 | (loud ? 1 : 0)) & 0x3ff;
                    if (Integer.bitCount(hits) >= 6) {
                        speech = true; voiced = 120; quietMs = 0;
                        Rec r = pipe ? new Rec() : null;
                        for (byte[] p : pre) { utt.write(p, 0, p.length); if (r != null) r.queue.add(p); }
                        rec = r;
                        if (r != null) main.post(() -> r.begin(true));
                    } else if (elapsed >= silenceMs || stopRequested) { main.post(() -> error("no-speech")); return; }
                } else {
                    utt.write(b, 0, b.length);
                    Rec r = rec; if (r != null) r.queue.add(b);
                    if (loud) { voiced += FRAME_MS; quietMs = 0; } else quietMs += FRAME_MS;
                    if (quietMs >= endMs || stopRequested || utt.size() > RATE * 2 * 30) break;
                }
            }
            if (closed) return;
            byte[] pcm = utt.toByteArray(); int v = voiced;
            main.post(() -> endOfSpeech(pcm, v));
        }

        // ---------- fin de frase ----------
        private void endOfSpeech(byte[] pcm, int voiced) {
            if (closed) return;
            ended = true; utterance = pcm; voicedMs = voiced;
            Rec r = rec;
            if (r == null || r.failed) { fallback(); return; }
            r.queue.add(EOF);
            main.postDelayed(() -> { if (!closed && rec == r) r.sr.stopListening(); }, 700);
            main.postDelayed(() -> { if (!closed && rec == r) { if (!r.partial.isEmpty()) finish(r.partial, 0); else { failCode = "timeout"; pipeFails++; fallback(); } } }, 2500);
        }
        private void finish(String text, float conf) { end("final", "text", (acc + " " + text).trim(), "conf", conf); }
        private void fallback() {
            if (!acc.isEmpty()) { finish("", 0); return; }
            // Un golpe o un ruido corto no es una frase.
            boolean noise = "no-speech".equals(failCode) && voicedMs < 600;
            if (canTranscribe && !noise && utterance != null) end("audio", "wav", Base64.encodeToString(wav(utterance), Base64.NO_WRAP), "why", String.valueOf(failCode));
            else error(failCode == null || "timeout".equals(failCode) ? "no-speech" : failCode);
        }

        /** El reconocimiento abre el micrófono por su cuenta. */
        void direct() { isDirect = true; ended = true; rec = new Rec(); rec.begin(false); }

        // ---------- reconocimiento de Android ----------
        private class Rec implements RecognitionListener {
            final LinkedBlockingQueue<byte[]> queue = new LinkedBlockingQueue<>();
            SpeechRecognizer sr; ParcelFileDescriptor in, out;
            String partial = ""; boolean failed; volatile boolean released;

            void begin(boolean fromPipe) {
                if (closed || released) return;
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "de-DE")
                    .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.getPackageName())
                    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                    .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, endMs)
                    .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, endMs);
                try {
                    if (fromPipe && Build.VERSION.SDK_INT >= 33) {
                        ParcelFileDescriptor[] p = ParcelFileDescriptor.createPipe(); in = p[0]; out = p[1];
                        i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, in)
                            .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
                            .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
                            .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, RATE);
                        new Thread(this::pump, "klartext-pipe").start();
                    }
                    sr = SpeechRecognizer.createSpeechRecognizer(ctx);
                    sr.setRecognitionListener(this);
                    sr.startListening(i);
                } catch (IOException | RuntimeException e) { Log.e(TAG, "recognizer", e); fail("start-failed", true); }
            }
            private void pump() {
                try (OutputStream o = new ParcelFileDescriptor.AutoCloseOutputStream(out)) {
                    while (!released) { byte[] b = queue.take(); if (b == EOF) break; o.write(b); }
                } catch (IOException | InterruptedException ignored) { /* el reconocimiento cerró antes */ }
            }
            void release() {
                released = true; queue.add(EOF);
                if (in != null) try { in.close(); } catch (IOException ignored) { }
                if (sr != null) { SpeechRecognizer s = sr; main.post(() -> { try { s.cancel(); s.destroy(); } catch (RuntimeException ignored) { } }); }
            }
            private void fail(String code, boolean pipeProblem) {
                failed = true; failCode = code;
                if (pipeProblem && !isDirect) pipeFails++;
                if (isDirect) { error(code); return; }
                if (ended) fallback();   // si aún hablas, se sigue grabando y se decide al terminar
            }
            private boolean stale() { return closed || released || rec != this; }

            @Override public void onReadyForSpeech(Bundle b) { if (!stale() && isDirect) emit("start"); }
            @Override public void onPartialResults(Bundle b) {
                if (stale()) return;
                String t = first(b); if (t.isEmpty()) return;
                partial = t; emit("partial", "text", (acc + " " + t).trim());
            }
            @Override public void onResults(Bundle b) {
                if (stale()) return;
                String t = first(b); if (t.isEmpty()) t = partial;
                if (t.isEmpty()) { fail("no-speech", false); return; }
                if (!isDirect) pipeFails = 0;
                float[] c = b.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES);
                if (ended || quietMs >= 500) { finish(t, c != null && c.length > 0 ? c[0] : 0); return; }
                // El reconocimiento cerró pero sigues hablando: se guarda lo dicho y se abre otro tramo.
                acc = (acc + " " + t).trim();
                Rec next = new Rec(); rec = next; release(); next.begin(true);
            }
            @Override public void onError(int e) {
                if (stale()) return;
                Log.w(TAG, "recognizer error " + e);
                switch (e) {
                    case SpeechRecognizer.ERROR_NO_MATCH: case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                        if (!partial.isEmpty() && ended) { finish(partial, 0); return; }
                        fail("no-speech", false); break;
                    case SpeechRecognizer.ERROR_NETWORK: case SpeechRecognizer.ERROR_NETWORK_TIMEOUT: case SpeechRecognizer.ERROR_SERVER: fail("network", false); break;
                    case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: fail("not-allowed", true); break;
                    case SpeechRecognizer.ERROR_AUDIO: fail("audio-capture", true); break;
                    default: fail("start-failed", true);
                }
            }
            @Override public void onBeginningOfSpeech() { }
            @Override public void onRmsChanged(float v) { }
            @Override public void onBufferReceived(byte[] b) { }
            @Override public void onEndOfSpeech() { }
            @Override public void onEvent(int t, Bundle b) { }
        }
    }

    private static String first(Bundle b) {
        ArrayList<String> l = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return l == null || l.isEmpty() || l.get(0) == null ? "" : l.get(0).trim();
    }
    private static byte[] wav(byte[] pcm) {
        return ByteBuffer.allocate(44 + pcm.length).order(ByteOrder.LITTLE_ENDIAN)
            .put("RIFF".getBytes()).putInt(36 + pcm.length).put("WAVEfmt ".getBytes()).putInt(16)
            .putShort((short) 1).putShort((short) 1).putInt(RATE).putInt(RATE * 2).putShort((short) 2).putShort((short) 16)
            .put("data".getBytes()).putInt(pcm.length).put(pcm).array();
    }
}
