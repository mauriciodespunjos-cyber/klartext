// Reconocimiento de voz (Chrome en Android usa el reconocimiento de Google).
// Reglas contra frases inventadas:
//  1. El micrófono nunca está abierto mientras suena el tutor.
//  2. Se descarta lo vacío, lo de confianza muy baja y lo que se parece a la última frase del tutor (eco).
import { isSpeaking } from './audio.js';
import { isNative, native, nativeListen, askMic } from './native.js';
import { canTranscribe, transcribe } from './llm.js';

export const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const sttSupported = isNative || !!SR;

const words = s => (s || '').toLowerCase().replace(/[^a-zäöüß\s]/gi, ' ').split(/\s+/).filter(Boolean);
function similarity(a, b) {
  const A = new Set(words(a)), B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let inter = 0; A.forEach(w => { if (B.has(w)) inter++; });
  return inter / Math.min(A.size, B.size);
}

// Devuelve null si el texto es aceptable, o el motivo del descarte.
export function rejectReason(text, confidence, lastTutor) {
  const t = (text || '').trim();
  const w = words(t);
  if (!w.length) return 'vacío';
  if (w.join('').length < 2) return 'demasiado corto';
  if (typeof confidence === 'number' && confidence > 0 && confidence < 0.35) return 'no se entendió bien';
  if (lastTutor && w.length >= 3 && similarity(t, lastTutor) >= 0.7) return 'parece la voz del tutor';
  return null;
}

let active = null;
export function isListening() { return !!active; }
export function stopListening() { if (active) active.abort(); }

// Escucha una intervención. onFinal(texto) solo se llama si pasa los filtros.
export function listen(o) { return isNative ? listenNative(o) : listenWeb(o); }

// App Android: graba la propia app, así que también escucha con la pantalla bloqueada.
function listenNative({ onStart, onInterim, onFinal, onReject, onError, onEnd, lastTutor, silenceMs = 8000 }) {
  if (isSpeaking()) { onError && onError('speaking'); return null; }
  if (active) active.abort();
  let ended = false, inner = null;
  const h = { stop() { if (inner) inner.stop(); }, abort() { if (inner) inner.abort(); cleanup(); } };
  function cleanup() { if (ended) return; ended = true; if (active === h) active = null; onEnd && onEnd(); }
  const deliver = (t, conf) => {
    if (ended) return;
    const why = rejectReason(t, conf, lastTutor);
    cleanup();
    if (why) onReject && onReject(why, t); else onFinal && onFinal(t);
  };
  active = h;
  askMic().then(ok => {
    if (ended) return;
    if (!ok) { cleanup(); onError && onError('not-allowed'); return; }
    inner = nativeListen({ silenceMs, endMs: 1100, canTranscribe: canTranscribe() }, async e => {
      if (ended) return;
      if (e.type === 'start') onStart && onStart();
      else if (e.type === 'partial') onInterim && onInterim(e.text);
      else if (e.type === 'final') deliver(e.text, e.conf);
      else if (e.type === 'error') { cleanup(); onError && onError(e.code); }
      else if (e.type === 'audio') {
        onInterim && onInterim('…');
        let t = null; try { t = await transcribe(e.wav); } catch (x) {}
        if (ended) return;
        if (t) { if (e.why === 'no-speech') native.recognizerMissed(); deliver(t); }
        else { cleanup(); onError && onError(t === null ? 'network' : 'no-speech'); }
      }
    });
  });
  return h;
}

function listenWeb({ onStart, onInterim, onFinal, onReject, onError, onEnd, lastTutor, silenceMs = 8000 }) {
  if (!SR) { onError && onError('unsupported'); return null; }
  if (isSpeaking()) { onError && onError('speaking'); return null; }
  if (active) active.abort();
  const rec = new SR();
  rec.lang = 'de-DE';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = '', lastInterim = '', conf = 0, heard = false, ended = false, silenceTimer = null, hardTimer = null, stableTimer = null;
  const h = {
    stop() { try { rec.stop(); } catch (e) {} },
    abort() { try { rec.abort(); } catch (e) {} cleanup(); },
  };
  function cleanup() {
    if (ended) return;
    ended = true; clearTimeout(silenceTimer); clearTimeout(hardTimer); clearTimeout(stableTimer);
    if (active === h) active = null;
    onEnd && onEnd();
  }
  rec.onstart = () => {
    started = true; clearTimeout(startTimer);
    onStart && onStart();
    // Tope de seguridad: algunos Android nunca avisan del final; a los 30 s se cierra y se procesa lo oído.
    hardTimer = setTimeout(() => { try { rec.stop(); } catch (e) {} setTimeout(() => { if (!ended) rec.onend(); }, 1500); }, 30000);
    silenceTimer = setTimeout(() => { if (!heard) { try { rec.abort(); } catch (e) {} onError && onError('no-speech'); cleanup(); } }, silenceMs);
  };
  rec.onresult = (e) => {
    heard = true;
    let interim = '';
    finalText = '';
    for (const r of e.results) {
      if (r.isFinal) { finalText += r[0].transcript; conf = r[0].confidence; }
      else interim += r[0].transcript;
    }
    lastInterim = interim.trim();
    // Fin de frase más rápido: si lo oído no cambia en 1,1 s, se da por terminado
    // (Chrome por sí solo espera más silencio antes de cerrar).
    clearTimeout(stableTimer);
    const now = (finalText + ' ' + interim).trim();
    if (now) stableTimer = setTimeout(() => { try { rec.stop(); } catch (e) {} }, 1100);
    onInterim && onInterim((finalText + ' ' + interim).trim());
  };
  rec.onerror = (e) => { const c = e && e.error; if (c !== 'aborted') onError && onError(c || 'error'); cleanup(); };
  rec.onend = () => {
    if (!ended) {
      // En algunos Android el reconocimiento termina sin marcar el resultado como final: se usa el último parcial.
      const t = (finalText.trim() || lastInterim);
      if (t) {
        const why = rejectReason(t, conf, lastTutor);
        if (why) onReject && onReject(why, t); else onFinal && onFinal(t);
      } else if (heard) onReject && onReject('vacío', '');
    }
    cleanup();
  };
  let started = false;
  const startTimer = setTimeout(() => { if (!started && !ended) { try { rec.abort(); } catch (e) {} onError && onError('start-timeout'); cleanup(); } }, 5000);
  try { rec.start(); } catch (e) { clearTimeout(startTimer); onError && onError('start-failed'); cleanup(); return null; }
  active = h;
  return h;
}
