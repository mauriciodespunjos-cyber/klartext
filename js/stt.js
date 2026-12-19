// Reconocimiento de voz (Chrome en Android usa el reconocimiento de Google).
// Reglas contra frases inventadas:
//  1. El micrófono nunca está abierto mientras suena el tutor.
//  2. Se descarta lo vacío, lo de confianza muy baja y lo que se parece a la última frase del tutor (eco).
import { isSpeaking } from './audio.js';

export const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const sttSupported = !!SR;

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
export function listen({ onStart, onInterim, onFinal, onReject, onError, onEnd, lastTutor, silenceMs = 8000 }) {
  if (!SR) { onError && onError('unsupported'); return null; }
  if (isSpeaking()) { onError && onError('speaking'); return null; }
  if (active) active.abort();
  const rec = new SR();
  rec.lang = 'de-DE';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = '', conf = 0, heard = false, ended = false, silenceTimer = null;
  const h = {
    stop() { try { rec.stop(); } catch (e) {} },
    abort() { try { rec.abort(); } catch (e) {} cleanup(); },
  };
  function cleanup() {
    if (ended) return;
    ended = true; clearTimeout(silenceTimer);
    if (active === h) active = null;
    onEnd && onEnd();
  }
  rec.onstart = () => {
    onStart && onStart();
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
    onInterim && onInterim((finalText + ' ' + interim).trim());
  };
  rec.onerror = (e) => { const c = e && e.error; if (c !== 'aborted') onError && onError(c || 'error'); cleanup(); };
  rec.onend = () => {
    if (!ended) {
      const t = finalText.trim();
      if (t) {
        const why = rejectReason(t, conf, lastTutor);
        if (why) onReject && onReject(why, t); else onFinal && onFinal(t);
      } else if (heard) onReject && onReject('vacío', '');
    }
    cleanup();
  };
  try { rec.start(); } catch (e) { onError && onError('start-failed'); cleanup(); return null; }
  active = h;
  return h;
}
