package app.klartext;

import android.content.Context;
import android.media.AudioAttributes;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/** Voz alemana del teléfono: la reserva cuando ninguna voz natural responde. */
class PhoneVoice {
    private final Context ctx; private final SpeechEngine.Sink sink;
    private TextToSpeech tts; private int state = -2; // -2 sin iniciar, -1 iniciando, 0 lista, 1 error
    private final List<Runnable> waiting = new ArrayList<>();

    PhoneVoice(Context c, SpeechEngine.Sink s) { ctx = c; sink = s; }

    // Todo en el hilo principal.
    void say(int id, String text, int voice, float pitch, float rate, float vol) {
        Runnable r = () -> {
            if (state != 0) { done(id); return; }
            List<Voice> de = new ArrayList<>();
            try { for (Voice v : tts.getVoices()) if ("de".equals(v.getLocale().getLanguage()) && !v.isNetworkConnectionRequired()) de.add(v); } catch (RuntimeException ignored) { }
            de.sort(Comparator.comparing(Voice::getName));
            if (!de.isEmpty()) tts.setVoice(de.get(voice % de.size())); else tts.setLanguage(Locale.GERMANY);
            tts.setPitch(pitch); tts.setSpeechRate(rate);
            Bundle b = new Bundle(); b.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, Math.min(1, vol));
            if (tts.speak(text, TextToSpeech.QUEUE_ADD, b, String.valueOf(id)) != TextToSpeech.SUCCESS) done(id);
        };
        if (state >= 0) { r.run(); return; }
        waiting.add(r);
        if (state == -2) {
            state = -1;
            tts = new TextToSpeech(ctx, s -> {
                state = s == TextToSpeech.SUCCESS ? 0 : 1;
                if (state == 0) {
                    tts.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
                    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String u) { }
                        @Override public void onDone(String u) { done(Integer.parseInt(u)); }
                        @Override public void onError(String u) { done(Integer.parseInt(u)); }
                    });
                }
                List<Runnable> w = new ArrayList<>(waiting); waiting.clear(); w.forEach(Runnable::run);
            });
        }
    }
    void stop() { waiting.clear(); if (state == 0) tts.stop(); }
    void shutdown() { if (tts != null) tts.shutdown(); }
    private void done(int id) { try { sink.send(new JSONObject().put("type", "said").put("id", id)); } catch (JSONException ignored) { } }
}
