// Voces naturales con rotación automática entre proveedores y cuentas.
// Las claves viven solo en este teléfono. Si una cuenta se queda sin cuota, se pasa a la siguiente
// en la misma frase; si fallan todas, se usa la voz del navegador.
import { settings, saveSettings, localDay } from './store.js';
import { createQueue, canStream } from './audio.js';

// Voces alemanas por defecto: f1 → Lena, m1 → Jonas, f2 → Frau Albers, m2 → Mehmet.
export const PROVIDER_TYPES = {
  gemini: {
    label: 'Google AI Studio (Gemini)', fields: ['key'], model: 'gemini-3.8-flash-lite-tts',
    models: ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-2.5-flash-preview-tts'],
    voices: { lena: 'Aoede', jonas: 'Puck', albers: 'Kore', mehmet: 'Charon' },
    help: 'Clave de aistudio.google.com. Voces de Gemini en alemán.',
  },
  elevenlabs: {
    label: 'ElevenLabs', fields: ['key'], model: 'eleven_flash_v2_5',
    voices: { lena: '21m00Tcm4TlvDq8ikWAM', jonas: 'pNInz6obpgDQGcFmaJgB', albers: 'EXAVITQu4vr4xnSDxMaL', mehmet: 'ErXwobaYiN019PkySvjV' },
    help: 'Clave en elevenlabs.io › Developers › API Keys. Las voces son IDs de voz.',
  },
  openai: {
    label: 'OpenAI', fields: ['key'], model: 'gpt-4o-mini-tts',
    voices: { lena: 'nova', jonas: 'onyx', albers: 'shimmer', mehmet: 'echo' },
    help: 'Clave en platform.openai.com › API keys.',
  },
  google: {
    label: 'Google Cloud TTS', fields: ['key'], model: '',
    voices: { lena: 'de-DE-Neural2-F', jonas: 'de-DE-Neural2-B', albers: 'de-DE-Neural2-C', mehmet: 'de-DE-Neural2-D' },
    help: 'Clave de API de Google Cloud con Text-to-Speech activado.',
  },
  azure: {
    label: 'Microsoft Azure', fields: ['key', 'region'], model: '',
    voices: { lena: 'de-DE-KatjaNeural', jonas: 'de-DE-ConradNeural', albers: 'de-DE-AmalaNeural', mehmet: 'de-DE-KillianNeural' },
    help: 'Clave y región (por ejemplo westeurope) del recurso Speech de Azure.',
  },
};

export function newProvider(type) {
  const t = PROVIDER_TYPES[type];
  return { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), type, label: t.label, key: '', region: '', model: t.model, voices: { ...t.voices }, enabled: true };
}

// ---------- estado de rotación ----------
const STATE_KEY = 'klartext.ttsstate.v1';
const state = (() => { try { return JSON.parse(localStorage.getItem(STATE_KEY) || '{}'); } catch (e) { return {}; } })();
const saveState = () => { try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch (e) {} };
const month = () => localDay().slice(0, 7);
function st(p) {
  const s = state[p.id] || (state[p.id] = {});
  // Si cambiaste la clave, el estado de "agotada" o "inválida" se borra.
  const fp = (p.key || '').slice(-6) + '|' + (p.region || '');
  if (s.fp !== fp) { s.fp = fp; s.until = 0; s.reason = ''; }
  if (s.month !== month()) { s.month = month(); s.chars = 0; }
  return s;
}
export function providerStatus(p) {
  const s = st(p);
  const now = Date.now();
  return { chars: s.chars || 0, exhausted: (s.until || 0) > now, until: s.until, reason: s.reason, lastMs: s.lastMs };
}
export function resetProvider(p) { const s = st(p); s.until = 0; s.reason = ''; saveState(); }

function nextMonthStart() { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime(); }
function mark(p, kind, detail) {
  const s = st(p), now = Date.now();
  if (kind === 'quota') { s.until = nextMonthStart(); s.reason = 'cuota agotada'; }
  else if (kind === 'auth') { s.until = now + 365 * 864e5; s.reason = 'clave inválida o sin permiso'; }
  else if (kind === 'rate') { s.until = now + 60e3; s.reason = 'demasiadas peticiones'; }
  else { s.until = now + 20e3; s.reason = 'no responde'; }
  if (detail) s.reason += ` (${String(detail).slice(0, 80)})`;
  saveState();
}

class TtsError extends Error { constructor(kind, detail) { super(kind); this.kind = kind; this.detail = detail; } }

async function failFrom(res, type) {
  let body = '';
  try { body = await res.text(); } catch (e) {}
  const low = body.toLowerCase();
  const s = res.status;
  if (s === 402) throw new TtsError('quota', s);
  if (s === 401 && type === 'elevenlabs' && low.includes('quota')) throw new TtsError('quota', 'quota_exceeded');
  if (s === 401) throw new TtsError('auth', s);
  if (s === 403) throw new TtsError(type === 'google' && (low.includes('quota') || low.includes('billing')) ? 'quota' : 'auth', s);
  if (s === 429) throw new TtsError(low.includes('insufficient_quota') || low.includes('quota_exceeded') ? 'quota' : 'rate', s);
  throw new TtsError('transient', s);
}

const escXml = s => String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

// PCM de 16 bits → archivo WAV que cualquier reproductor entiende.
function pcmToWav(chunks, rate) {
  const len = chunks.reduce((a, c) => a + c.length, 0);
  const buf = new ArrayBuffer(44 + len), v = new DataView(buf), u8 = new Uint8Array(buf);
  const w = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + len, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, len, true);
  let off = 44; for (const c of chunks) { u8.set(c, off); off += c.length; }
  return new Blob([buf], { type: 'audio/wav' });
}
const b64ToBytes = b => { const bin = atob(b); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

// Audio que se va recibiendo: push() añade trozos y chunks() los entrega en orden según llegan.
function liveClip(rate) {
  const got = []; let ended = false, wake = null;
  const poke = () => { if (wake) { wake(); wake = null; } };
  return {
    rate,
    push(c) { got.push(c); poke(); },
    end() { ended = true; poke(); },
    async *chunks() { for (let i = 0; ;) { if (i < got.length) yield got[i++]; else if (ended) return; else await new Promise(r => { wake = r; }); } },
  };
}

const SYNTH = {
  // Gemini TTS en streaming: la frase completa llega en menos de un segundo.
  // onLive(voz): se llama con el primer trozo, para empezar a hablar mientras llega el resto.
  async gemini(p, text, voice, signal, onLive) {
    const t = PROVIDER_TYPES.gemini;
    const models = [p.model || t.model, ...t.models.filter(m => m !== (p.model || t.model))];
    let lastErr;
    for (const model of models) {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: 'POST', signal,
        headers: { 'x-goog-api-key': p.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }),
      });
      // Cada modelo tiene su propio cupo: si uno está saturado (429) o no existe, se prueba el siguiente.
      if (res.status === 404 || res.status === 400 || res.status === 429) { lastErr = res.status; continue; }
      if (!res.ok) await failFrom(res, 'gemini');
      if (lastErr !== 429 && model !== p.model) { p.model = model; saveSettings(); }
      const chunks = []; let rate = 24000, wav = null, live = null;
      try {
      const reader = res.body.getReader(), dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          let d; try { d = JSON.parse(line.slice(5)); } catch (e) { continue; }
          for (const part of ((d.candidates || [])[0]?.content?.parts || [])) {
            const inl = part.inlineData; if (!inl || !inl.data) continue;
            const mt = inl.mimeType || '';
            if (mt.includes('wav')) { wav = b64ToBytes(inl.data); continue; }
            const m = mt.match(/rate=(\d+)/); if (m) rate = +m[1];
            const c = b64ToBytes(inl.data);
            chunks.push(c);
            if (!live && onLive && rate === 24000) { live = liveClip(rate); onLive(live); }
            if (live) live.push(c);
          }
        }
      }
      } finally { if (live) live.end(); }
      if (wav) return new Blob([wav], { type: 'audio/wav' });
      if (!chunks.length) throw new TtsError('transient', 'sin audio');
      return pcmToWav(chunks, rate);
    }
    throw new TtsError(lastErr === 429 ? 'rate' : 'auth', lastErr === 429 ? 429 : `modelo no disponible (${lastErr})`);
  },
  async elevenlabs(p, text, voice, signal) {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_64`, {
      method: 'POST', signal,
      headers: { 'xi-api-key': p.key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: p.model || 'eleven_flash_v2_5', language_code: 'de' }),
    });
    if (!res.ok) await failFrom(res, 'elevenlabs');
    return res.blob();
  },
  async openai(p, text, voice, signal) {
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST', signal,
      headers: { Authorization: `Bearer ${p.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: p.model || 'gpt-4o-mini-tts', voice, input: text, response_format: 'mp3', instructions: 'Sprich natürliches, klares Hochdeutsch in freundlichem Ton.' }),
    });
    if (!res.ok) await failFrom(res, 'openai');
    return res.blob();
  },
  async google(p, text, voice, signal) {
    const res = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(p.key)}`, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: { text }, voice: { languageCode: 'de-DE', name: voice }, audioConfig: { audioEncoding: 'MP3' } }),
    });
    if (!res.ok) await failFrom(res, 'google');
    const j = await res.json();
    const bin = atob(j.audioContent || '');
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: 'audio/mpeg' });
  },
  async azure(p, text, voice, signal) {
    const region = (p.region || 'westeurope').trim();
    const res = await fetch(`https://${encodeURIComponent(region)}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST', signal,
      headers: { 'Ocp-Apim-Subscription-Key': p.key, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3' },
      body: `<speak version='1.0' xml:lang='de-DE'><voice name='${escXml(voice)}'>${escXml(text)}</voice></speak>`,
    });
    if (!res.ok) await failFrom(res, 'azure');
    return res.blob();
  },
};

// ---------- caché de audio (IndexedDB) ----------
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    try {
      const r = indexedDB.open('klartext-audio', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('clips');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
    } catch (e) { resolve(null); }
  });
  return dbp;
}
async function cacheGet(k) {
  const d = await db(); if (!d) return null;
  return new Promise(res => { try { const q = d.transaction('clips').objectStore('clips').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch (e) { res(null); } });
}
async function cachePut(k, blob) {
  const d = await db(); if (!d) return;
  try {
    const tx = d.transaction('clips', 'readwrite'), os = tx.objectStore('clips');
    os.put({ blob, at: Date.now() }, k);
    // Límite aproximado: 400 frases. Borra las más antiguas.
    const cnt = os.count();
    cnt.onsuccess = () => {
      if (cnt.result <= 400) return;
      let extra = cnt.result - 400;
      os.openCursor().onsuccess = e => { const c = e.target.result; if (c && extra-- > 0) { c.delete(); c.continue(); } };
    };
  } catch (e) {}
}
const cacheKey = (tutorId, text) => `${tutorId}|${text.trim()}`;

// ---------- síntesis con rotación ----------
function activeProviders() {
  const now = Date.now();
  return settings.ttsProviders.filter(p => p.enabled && p.key && !((st(p).until || 0) > now));
}
export function hasNaturalVoice() { return activeProviders().length > 0; }

// Devuelve {url} con audio natural, o {text} para que suene con la voz del navegador.
export async function synth(text, tutor, signal) {
  const clean = text.replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const ck = cacheKey(tutor.id, clean);
  const hit = await cacheGet(ck);
  if (hit && hit.blob) return { url: URL.createObjectURL(hit.blob), cached: true };
  for (const p of activeProviders()) {
    const voice = (p.voices && p.voices[tutor.id]) || PROVIDER_TYPES[p.type].voices[tutor.id];
    const ac = new AbortController();
    const onOuter = () => ac.abort();
    if (signal) signal.addEventListener('abort', onOuter, { once: true });
    let detached = false;
    let t = setTimeout(() => ac.abort(), 5000); // si la voz natural tarda más, suena la del teléfono
    const t0 = performance.now();
    try {
      let gotLive; const liveP = new Promise(r => { gotLive = r; });
      const full = SYNTH[p.type](p, clean, voice, ac.signal, canStream() ? l => {
        // Ya está sonando: el límite pasa a ser para la frase entera.
        clearTimeout(t); t = setTimeout(() => ac.abort(), 20000);
        gotLive({ live: l, provider: p.label });
      } : null).then(blob => {
        if (!blob || blob.size < 200) throw new TtsError('transient', 'audio vacío');
        const s = st(p); s.chars = (s.chars || 0) + clean.length; s.lastMs = Math.round(performance.now() - t0); saveState();
        cachePut(ck, blob);
        return { url: URL.createObjectURL(blob), provider: p.label };
      });
      const clip = await Promise.race([full, liveP]);
      if (clip.live) { detached = true; full.then(c => URL.revokeObjectURL(c.url), () => {}).finally(() => { clearTimeout(t); if (signal) signal.removeEventListener('abort', onOuter); }); }
      return clip;
    } catch (e) {
      if (signal && signal.aborted) return null;
      mark(p, e instanceof TtsError ? e.kind : 'transient', e && e.detail);
    } finally {
      if (!detached) { clearTimeout(t); if (signal) signal.removeEventListener('abort', onOuter); }
    }
  }
  return { text: clean };
}

// Prueba un proveedor desde Ajustes.
export async function testProvider(p, tutor) {
  const voice = (p.voices && p.voices[tutor.id]) || PROVIDER_TYPES[p.type].voices[tutor.id];
  const t0 = performance.now();
  try {
    const blob = await SYNTH[p.type](p, 'Hallo! Schön, dass du da bist.', voice, AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined);
    resetProvider(p);
    return { ok: true, ms: Math.round(performance.now() - t0), url: URL.createObjectURL(blob) };
  } catch (e) {
    return { ok: false, kind: e.kind || 'transient', detail: e.detail || e.message };
  }
}

// ---------- hablar mientras llega el texto ----------
// Corta el texto en frases: la primera frase empieza a sonar en cuanto termina de llegar.
function splitSentences(text, final) {
  const out = [];
  const re = /[^.!?…]+[.!?…]+["»”)]*\s+/g;
  let m, last = 0;
  while ((m = re.exec(text))) { out.push(m[0]); last = re.lastIndex; }
  const rest = text.slice(last);
  if (final && rest.trim()) out.push(rest);
  return { parts: out, consumed: final ? text.length : last };
}

// Gemini gratuito admite pocas peticiones por minuto: con él se pide la respuesta entera de una vez
// (llega en ~1 s) en lugar de frase por frase, y no se pregenera audio.
const lowRpm = () => { const a = activeProviders(); return a.length > 0 && a[0].type === 'gemini'; };

export function createSpeaker({ tutor, level, onStart, onEnd }) {
  const queue = createQueue({ tutor, level, onStart, onEnd });
  const ac = new AbortController();
  const whole = lowRpm();
  let consumed = 0, buffer = '';
  const enqueue = (s) => {
    const txt = s.trim();
    if (!txt) return;
    queue.push(synth(txt, tutor, ac.signal));
  };
  return {
    // textSoFar: todo el texto alemán recibido hasta ahora.
    feed(textSoFar) {
      buffer = textSoFar;
      const { parts, consumed: c } = splitSentences(buffer.slice(consumed), false);
      // Con Gemini (pocas peticiones por minuto): la primera frase en cuanto está completa, para que la voz
      // empiece ya, y el resto de una vez al final. Así son solo 2 peticiones por respuesta.
      if (whole) { if (consumed === 0 && parts.length) { enqueue(parts[0]); consumed += buffer.indexOf(parts[0]) + parts[0].length; } return; }
      parts.forEach(enqueue);
      consumed += c;
    },
    finish(finalText) {
      if (finalText != null) buffer = finalText;
      const { parts } = splitSentences(buffer.slice(consumed), true);
      if (whole) enqueue(parts.join(' ')); else parts.forEach(enqueue);
      consumed = buffer.length;
      queue.close();
      return queue.done;
    },
    stop() { ac.abort(); queue.stop(); },
    done: queue.done,
  };
}

// Dice un texto completo (vocabulario, repetir, etc.).
export function sayText(text, tutor, level, hooks = {}) {
  const sp = createSpeaker({ tutor, level, ...hooks });
  sp.finish(text);
  return sp;
}

// Pregenera audio en segundo plano (apertura y vocabulario de la lección).
export function prefetch(texts, tutor) {
  if (!hasNaturalVoice() || lowRpm()) return;
  texts.filter(Boolean).slice(0, 10).forEach((t, i) => setTimeout(() => synth(t, tutor).then(c => { if (c && c.url) URL.revokeObjectURL(c.url); }).catch(() => {}), i * 250));
}

export function saveProviders() { saveSettings(); }

// ---------- detectar el servicio de una clave por su formato ----------
// Devuelve 'anthropic', 'elevenlabs', 'openai', 'google', 'azure' o null si no se reconoce.
export function detectKeyType(raw) {
  const k = (raw || '').trim();
  if (/^sk-ant-/.test(k)) return 'anthropic';
  if (/^(AIza[0-9A-Za-z_-]{30,}|AQ\.[0-9A-Za-z_.-]{20,})$/.test(k)) return 'gemini';
  if (/^nvapi-[A-Za-z0-9_-]{20,}$/.test(k)) return 'nvidia';
  if (/^cf[a-z]{0,3}_[A-Za-z0-9_-]{20,}$/.test(k)) return 'cloudflare';
  if (/^[a-f0-9]{32}\.[A-Za-z0-9]{10,}$/.test(k)) return 'zai';
  if (/^sk_[a-f0-9]{40,}$/i.test(k)) return 'elevenlabs';
  if (/^sk-(proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}$/.test(k)) return 'openai';
  if (/^[a-f0-9]{32}$/i.test(k) || /^[A-Za-z0-9]{84}$/.test(k)) return 'azure';
  return null;
}

// Las claves de Azure solo valen en su región: se prueban las más comunes.
const AZURE_REGIONS = ['westeurope', 'germanywestcentral', 'northeurope', 'eastus', 'eastus2', 'westus2', 'westus', 'centralus', 'southcentralus', 'uksouth', 'francecentral', 'brazilsouth', 'canadacentral', 'switzerlandnorth', 'southeastasia', 'japaneast', 'australiaeast', 'centralindia'];
export async function findAzureRegion(key) {
  for (const region of AZURE_REGIONS) {
    try {
      const res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/voices/list`, {
        headers: { 'Ocp-Apim-Subscription-Key': key },
        signal: AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined,
      });
      if (res.ok) return region;
    } catch (e) {}
  }
  return null;
}

// Si el formato no se reconoce, prueba la clave en cada servicio de voz.
export async function probeUnknownKey(key, tutor) {
  for (const type of ['elevenlabs', 'openai', 'google']) {
    const p = newProvider(type); p.key = key;
    const r = await testProvider(p, tutor);
    if (r.ok || r.kind === 'quota') return type;
  }
  const region = await findAzureRegion(key);
  return region ? 'azure' : null;
}
