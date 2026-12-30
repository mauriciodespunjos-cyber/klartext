// Reproducción de la voz del tutor como audio multimedia (no como llamada):
// así los botones de volumen del teléfono funcionan y suena por el altavoz.
// Un GainNode permite subir el volumen por encima del 100 %.
import { settings } from './store.js';
import { isNative, nativeSay } from './native.js';

let ctx = null, gain = null, el = null;
let pcmCtx = null, pcmGain = null; // para la voz que suena mientras aún se está generando

// Debe llamarse desde un toque del usuario (los navegadores lo exigen para reproducir audio).
export function unlockAudio() {
  try {
    if (!el) {
      el = new Audio();
      el.preload = 'auto';
      el.setAttribute('playsinline', '');
      // Media Session: el sistema lo trata como reproducción multimedia.
      if ('mediaSession' in navigator) {
        try { navigator.mediaSession.metadata = new MediaMetadata({ title: 'Klartext', artist: 'Tu tutor de alemán' }); } catch (e) {}
      }
    }
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        ctx = new AC();
        gain = ctx.createGain();
        ctx.createMediaElementSource(el).connect(gain);
        gain.connect(ctx.destination);
      }
    }
    if (!pcmCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) { pcmCtx = new AC({ sampleRate: 24000 }); pcmGain = pcmCtx.createGain(); pcmGain.connect(pcmCtx.destination); }
    }
    resumeAudio();
    applyVolume();
  } catch (e) { /* sin WebAudio: se usa el volumen normal del elemento */ }
}

// Al volver a la app, Android puede haber suspendido el audio.
export function resumeAudio() { try { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); if (pcmCtx && pcmCtx.state !== 'running') pcmCtx.resume().catch(() => {}); } catch (e) {} }

export function applyVolume() {
  const v = Math.max(0.2, Math.min(1.5, settings.volume || 1));
  if (pcmGain) pcmGain.gain.value = v;
  if (gain) gain.gain.value = v; else if (el) el.volume = Math.min(1, v);
}

let browserVoices = [];
function loadVoices() { try { browserVoices = speechSynthesis.getVoices().filter(v => v.lang && v.lang.toLowerCase().startsWith('de')); } catch (e) {} }
if ('speechSynthesis' in window) { loadVoices(); try { speechSynthesis.onvoiceschanged = loadVoices; } catch (e) {} }

function playUrl(url, signal) {
  return new Promise((resolve) => {
    if (!el) unlockAudio();
    resumeAudio();
    const done = () => { el.onended = el.onerror = null; resolve(); };
    el.onended = done; el.onerror = done;
    if (signal) signal.addEventListener('abort', () => { try { el.pause(); } catch (e) {} done(); }, { once: true });
    el.src = url;
    el.playbackRate = settings.rate || 1;
    try { el.preservesPitch = true; } catch (e) {}
    const p = el.play();
    if (p && p.catch) p.catch(done);
  });
}

// Voz en directo: suena en cuanto llegan los primeros trozos, sin esperar a la frase entera.
export const canStream = () => !!pcmCtx && pcmCtx.state === 'running' && (settings.rate || 1) === 1;
async function playStream(live, signal) {
  resumeAudio();
  const srcs = new Set();
  let next = 0, pend = [], pendLen = 0, last = Promise.resolve();
  const flush = () => {
    if (!pendLen) return;
    const n = pendLen >> 1, buf = pcmCtx.createBuffer(1, n, live.rate), out = buf.getChannelData(0);
    const all = new Uint8Array(pendLen); let o = 0; for (const c of pend) { all.set(c, o); o += c.length; }
    const dv = new DataView(all.buffer);
    for (let i = 0; i < n; i++) out[i] = dv.getInt16(i * 2, true) / 32768;
    pend = []; pendLen = 0;
    const s = pcmCtx.createBufferSource(); s.buffer = buf; s.connect(pcmGain);
    const now = pcmCtx.currentTime;
    if (next < now + 0.02) next = now + 0.12; // colchón al empezar, o si la red se retrasó
    s.start(next); next += buf.duration;
    srcs.add(s);
    last = new Promise(r => { s.onended = () => { srcs.delete(s); r(); }; });
  };
  const stop = () => { srcs.forEach(s => { try { s.stop(); } catch (e) {} }); };
  if (signal) signal.addEventListener('abort', stop, { once: true });
  for await (const c of live.chunks()) {
    if (signal && signal.aborted) return;
    pend.push(c); pendLen += c.length;
    if (pendLen >= live.rate * 2 * 0.2) flush(); // de 200 en 200 ms
  }
  if (signal && signal.aborted) return;
  flush();
  // Tope por si el sistema suspende el audio y nunca avisa del final.
  await Promise.race([last, new Promise(r => setTimeout(r, Math.max(0, next - pcmCtx.currentTime) * 1000 + 1500))]);
}

function playBrowser(text, tutor, level, signal) {
  if (isNative) return nativeSay({ text, voice: { lena: 0, jonas: 1, albers: 2, mehmet: 3 }[tutor.id] || 0, pitch: tutor.pitch || 1, rate: (level === 'A1' ? 0.85 : level === 'A2' ? 0.92 : 1) * (settings.rate || 1), volume: Math.min(1, settings.volume || 1) }, signal);
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'de-DE';
      if (browserVoices.length) {
        const idx = { lena: 0, jonas: 1, albers: 2, mehmet: 3 }[tutor.id] || 0;
        u.voice = browserVoices[idx % browserVoices.length];
      }
      u.pitch = tutor.pitch || 1;
      u.rate = (level === 'A1' ? 0.85 : level === 'A2' ? 0.92 : 1) * (settings.rate || 1);
      u.volume = Math.min(1, settings.volume || 1);
      // Fallo conocido de Chrome en Android: a veces no dispara onend. Un tope por longitud evita que se quede pegado.
      const guard = setTimeout(resolve, 2500 + text.length * 110);
      u.onend = u.onerror = () => { clearTimeout(guard); resolve(); };
      if (signal) signal.addEventListener('abort', () => { try { speechSynthesis.cancel(); } catch (e) {} clearTimeout(guard); resolve(); }, { once: true });
      speechSynthesis.speak(u);
    } catch (e) { resolve(); }
  });
}

// Cola de reproducción: los fragmentos se generan en paralelo y suenan en orden.
let current = null;
export function isSpeaking() { return !!(current && !current.finished); }
export function stopSpeaking() { if (current) current.stop(); try { speechSynthesis.cancel(); } catch (e) {} }

export function createQueue({ tutor, level, onStart, onEnd }) {
  if (current) current.stop();
  const ac = new AbortController();
  const items = [];
  let closed = false, started = false, playing = false, finished = false, resolveDone;
  const done = new Promise(r => { resolveDone = r; });
  const q = {
    get finished() { return finished; },
    done,
    push(clipPromise) { items.push(clipPromise); pump(); },
    close() { closed = true; pump(); },
    stop() { ac.abort(); items.length = 0; finish(); },
  };
  function finish() { if (finished) return; finished = true; if (onEnd) onEnd(); resolveDone(); if (current === q) current = null; }
  async function pump() {
    if (playing || finished) return;
    if (!items.length) { if (closed) finish(); return; }
    playing = true;
    const clip = await items.shift().catch(() => null);
    if (!ac.signal.aborted && clip) {
      if (!started) { started = true; if (onStart) onStart(); }
      if (clip.live) await playStream(clip.live, ac.signal).catch(() => {});
      else if (clip.url) await playUrl(clip.url, ac.signal);
      else if (clip.text) await playBrowser(clip.text, tutor, level, ac.signal);
    }
    playing = false;
    pump();
  }
  current = q;
  return q;
}
