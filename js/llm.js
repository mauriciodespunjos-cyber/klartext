// IA del tutor con rotación automática entre servicios (Google AI Studio / Gemini, Claude,
// NVIDIA, Z.AI, Cloudflare). Streaming, tiempo límite y reintento: si un servicio se agota o falla,
// se pasa al siguiente en la misma petición.
import { settings, saveSettings } from './store.js';
import { isNative, nativeFetch } from './native.js';

export const LLM_TYPES = {
  gemini:     { label: 'Google AI Studio (Gemini)', models: ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest'] }, // gemini-flash-latest se quitó: tarda hasta 35 s y su razonamiento dejaba respuestas vacías
  anthropic:  { label: 'Claude (Anthropic)',        models: ['claude-haiku-5-5'] },
  nvidia:     { label: 'NVIDIA',                    models: ['meta/llama-3.3-70b-instruct', 'meta/llama-3.1-8b-instruct'], base: 'https://integrate.api.nvidia.com/v1' },
  zai:        { label: 'Z.AI (GLM)',                models: ['glm-4.5-flash', 'glm-4.5-air'], base: 'https://api.z.ai/api/paas/v4' },
  cloudflare: { label: 'Cloudflare Workers AI',     models: ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast'] },
};

export function newLlmProvider(type, key) {
  return { id: 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), type, label: LLM_TYPES[type].label, key, accountId: '', enabled: true };
}

// Migración: versiones anteriores guardaban solo claves de Claude en llmKeys.
if (!Array.isArray(settings.llmProviders)) settings.llmProviders = [];
if (settings.llmKeys && settings.llmKeys.length) {
  settings.llmKeys.forEach(k => { if (!settings.llmProviders.some(p => p.key === k)) settings.llmProviders.push(newLlmProvider('anthropic', k)); });
  settings.llmKeys = [];
  saveSettings();
}
export const hasLlm = () => settings.llmProviders.some(p => p.enabled && p.key);

// ---------- estado de cada servicio ----------
const STATE_KEY = 'klartext.llmstate.v2';
const state = (() => { try { return JSON.parse(localStorage.getItem(STATE_KEY) || '{}'); } catch (e) { return {}; } })();
const saveState = () => { try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch (e) {} };
function st(p) {
  const s = state[p.id] || (state[p.id] = {});
  const fp = (p.key || '').slice(-6) + '|' + (p.accountId || '');
  if (s.fp !== fp) { s.fp = fp; s.until = 0; s.reason = ''; s.model = 0; }
  return s;
}
export function llmStatus(p) { const s = st(p); return { exhausted: (s.until || 0) > Date.now(), until: s.until, reason: s.reason, lastMs: s.lastMs, model: LLM_TYPES[p.type].models[s.model || 0] }; }
export function resetLlmStatus() { settings.llmProviders.forEach(p => { const s = st(p); s.until = 0; s.reason = ''; }); saveState(); }

export class TutorError extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }
class ProvError extends Error { constructor(kind, detail) { super(kind); this.kind = kind; this.detail = detail; } }

function mark(p, kind, detail) {
  const s = st(p), now = Date.now();
  const map = {
    auth: [365 * 864e5, 'clave inválida o sin permiso'],
    credit: [6 * 36e5, 'sin saldo'],
    rate: [8e3, 'límite de peticiones por minuto'],
    unreachable: [10 * 60e3, 'el navegador no puede conectar con este servicio'],
    config: [365 * 864e5, 'falta configuración'],
    transient: [8e3, 'no responde'],
  };
  const [ms, why] = map[kind] || map.transient;
  s.until = now + ms; s.reason = why + (detail ? ` (${String(detail).slice(0, 60)})` : '');
  saveState();
}

async function httpFail(res) {
  let body = ''; try { body = await res.text(); } catch (e) {}
  const s = res.status, low = body.toLowerCase();
  if (s === 401 || s === 403) throw new ProvError('auth', s);
  if (s === 402 || /credit balance|billing|insufficient_quota|insufficient balance/.test(low)) throw new ProvError('credit', s);
  if (s === 429) throw new ProvError('rate', s);
  if (s === 404 || s === 400) throw new ProvError('model', `${s} ${body.slice(0, 120)}`);
  throw new ProvError('transient', s);
}

// Lee un flujo SSE y llama a onData(json) por cada evento "data:".
async function readSSE(res, onData) {
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try { onData(JSON.parse(data)); } catch (e) {}
    }
  }
}

// Gemini no necesita additionalProperties; se quita por compatibilidad.
function stripExtra(x) {
  if (Array.isArray(x)) return x.map(stripExtra);
  if (x && typeof x === 'object') { const o = {}; for (const [k, v] of Object.entries(x)) if (k !== 'additionalProperties') o[k] = stripExtra(v); return o; }
  return x;
}

// ---------- adaptadores ----------
// Cada uno: (p, model, {system, messages, maxTokens, json, onText, signal}) → texto final.
const ADAPTERS = {
  async gemini(p, model, o) {
    const contents = o.messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    const gen = { maxOutputTokens: o.maxTokens };
    // Razonamiento mínimo: respuesta más rápida y sin gastar los tokens de salida pensando.
    if (model.includes('flash-lite')) gen.thinkingConfig = { thinkingLevel: 'minimal' };
    if (o.json) gen.responseMimeType = 'application/json';
    if (o.schema) gen.responseJsonSchema = stripExtra(o.schema);
    const body = JSON.stringify({ systemInstruction: { parts: [{ text: o.system }] }, contents, generationConfig: gen });
    const base = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`;
    const headers = { 'x-goog-api-key': p.key, 'Content-Type': 'application/json' };
    let res;
    try {
      res = await fetch(o.onText ? `${base}:streamGenerateContent?alt=sse` : `${base}:generateContent`, { method: 'POST', headers, body, signal: o.signal });
    } catch (e) { if (o.signal && o.signal.aborted) throw e; throw new ProvError('unreachable'); }
    if (!res.ok) await httpFail(res);
    if (!o.onText) {
      const d = await res.json();
      return ((d.candidates || [])[0]?.content?.parts || []).filter(x => x.text && !x.thought).map(x => x.text).join('');
    }
    let text = '';
    await readSSE(res, d => {
      const parts = (d.candidates || [])[0]?.content?.parts || [];
      for (const x of parts) if (x.text && !x.thought) { text += x.text; o.onText(text); }
    });
    // Respuesta vacía (cortada o bloqueada): se trata como fallo pasajero y se prueba otro modelo.
    if (!text.trim()) throw new ProvError('transient', 'respuesta vacía');
    return text;
  },

  async anthropic(p, model, o) {
    const Anthropic = await loadSdk();
    const c = new Anthropic({ apiKey: p.key, dangerouslyAllowBrowser: true, maxRetries: 0, timeout: 45000 });
    const params = {
      model, max_tokens: o.maxTokens,
      system: [{ type: 'text', text: o.system, cache_control: { type: 'ephemeral' } }],
      messages: o.messages, output_config: { effort: 'low' },
    };
    if (o.schema) params.output_config.format = { type: 'json_schema', schema: o.schema };
    if (model.includes('haiku')) params.thinking = { type: 'disabled' };
    try {
      if (!o.onText) {
        const msg = await c.messages.create(params, { signal: o.signal });
        return msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
      }
      const stream = c.messages.stream(params, { signal: o.signal });
      stream.on('text', (_d, snap) => o.onText(snap));
      const msg = await stream.finalMessage();
      return msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
    } catch (e) {
      if (e instanceof Anthropic.APIUserAbortError) throw e;
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new ProvError('auth');
      if (e instanceof Anthropic.RateLimitError) throw new ProvError('rate');
      if (e instanceof Anthropic.BadRequestError) throw new ProvError(/credit|balance/i.test(e.message || '') ? 'credit' : 'model', e.message);
      if (e instanceof Anthropic.APIConnectionError) throw new ProvError('unreachable');
      throw new ProvError('transient', e.message);
    }
  },

  // NVIDIA, Z.AI y Cloudflare usan el formato de OpenAI.
  async openai(p, model, o, url) {
    const body = { model, max_tokens: o.maxTokens, stream: !!o.onText, messages: [{ role: 'system', content: o.system }, ...o.messages] };
    if (o.json) body.response_format = { type: 'json_object' };
    let res;
    try {
      res = await (isNative ? nativeFetch : fetch)(url, { method: 'POST', signal: o.signal, headers: { Authorization: `Bearer ${p.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) {
      if (o.signal && o.signal.aborted) throw e;
      throw new ProvError('unreachable'); // normalmente CORS: el servicio no acepta llamadas desde el navegador
    }
    if (!res.ok) await httpFail(res);
    if (!o.onText) { const d = await res.json(); return d.choices?.[0]?.message?.content || ''; }
    let text = '';
    await readSSE(res, d => { const t = d.choices?.[0]?.delta?.content; if (t) { text += t; o.onText(text); } });
    return text;
  },
  nvidia(p, m, o) { return ADAPTERS.openai(p, m, o, `${LLM_TYPES.nvidia.base}/chat/completions`); },
  zai(p, m, o) { return ADAPTERS.openai(p, m, o, `${LLM_TYPES.zai.base}/chat/completions`); },
  cloudflare(p, m, o) {
    if (!p.accountId) throw new ProvError('config', 'falta el ID de cuenta');
    return ADAPTERS.openai(p, m, o, `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(p.accountId)}/ai/v1/chat/completions`);
  },
};

// SDK oficial de Anthropic (v1.17.0) empaquetado en el repo; solo se carga si usas una clave de Claude.
const SDK_URL = './vendor/anthropic-sdk-1.17.0.mjs';
let sdkPromise = null;
const loadSdk = () => sdkPromise || (sdkPromise = import(SDK_URL).then(m => m.default || m.Anthropic));

function usable() {
  const now = Date.now();
  return settings.llmProviders.filter(p => p.enabled && p.key && !((st(p).until || 0) > now));
}

// Prueba los servicios en orden, con tiempo límite hasta el primer trozo de respuesta.
async function run(o) {
  if (!settings.llmProviders.length) throw new TutorError('no_key');
  const list = usable();
  if (!list.length) throw new TutorError('all_keys_exhausted');
  let lastErr = null, retried = false, anyTimeout = false, off = 0, offFor = null;
  for (let i = 0; i < list.length; i++) {
    const p = list[i], s = st(p);
    const models = LLM_TYPES[p.type].models;
    if (offFor !== p) { off = 0; offFor = p; }
    // Con 'off' > 0 se prueba otro modelo del mismo servicio (cada modelo de Gemini tiene su propio cupo).
    const model = models[((s.model || 0) + off) % models.length] || models[0];
    const ac = new AbortController();
    const onOuter = () => ac.abort();
    if (o.signal) o.signal.addEventListener('abort', onOuter, { once: true });
    let got = false, timedOut = false;
    const t1 = setTimeout(() => { if (!got) { timedOut = true; ac.abort(); } }, o.firstTokenMs);
    const t2 = setTimeout(() => { timedOut = true; ac.abort(); }, o.totalMs);
    const t0 = performance.now();
    try {
      const out = await ADAPTERS[p.type](p, model, { ...o, signal: ac.signal, onText: o.onText ? (t) => { got = true; o.onText(t); } : null });
      s.lastMs = Math.round(performance.now() - t0); saveState();
      return out;
    } catch (e) {
      if (o.signal && o.signal.aborted) throw new TutorError('aborted');
      lastErr = e;
      if (timedOut) {
        anyTimeout = true;
        // Lento: un reintento y, si vuelve a tardar, al siguiente servicio.
        if (!retried) { retried = true; i--; continue; }
        retried = false; mark(p, 'transient', 'tarda demasiado'); continue;
      }
      const kind = e instanceof ProvError ? e.kind : 'transient';
      if (kind === 'model' && (s.model || 0) < models.length - 1) { s.model = (s.model || 0) + 1; saveState(); i--; continue; }
      if ((kind === 'rate' || kind === 'transient') && off < models.length - 1) { off++; i--; continue; }
      mark(p, kind === 'model' ? 'config' : kind, e.detail);
    } finally {
      clearTimeout(t1); clearTimeout(t2);
      if (o.signal) o.signal.removeEventListener('abort', onOuter);
    }
  }
  throw new TutorError(anyTimeout ? 'timeout' : 'all_keys_exhausted', lastErr && lastErr.message);
}

export async function streamText({ system, messages, maxTokens = 600, onText, signal, firstTokenMs = 10000, totalMs = 40000 }) {
  return run({ system, messages, maxTokens, onText, signal, firstTokenMs, totalMs });
}

export async function askJSON({ system, prompt, schema, maxTokens = 1200, signal, timeoutMs = 20000 }) {
  // El esquema va también en el texto, para los servicios que no admiten salidas estructuradas.
  const full = schema ? `${prompt}\n\nResponde con un objeto JSON que cumpla exactamente este esquema (mismas claves): ${JSON.stringify(stripExtra(schema))}` : prompt;
  const text = await run({ system: system || 'Responde solo con un objeto JSON válido, sin texto adicional.', messages: [{ role: 'user', content: full }], maxTokens, json: true, schema, signal, firstTokenMs: timeoutMs, totalMs: timeoutMs });
  const m = (text || '').match(/\{[\s\S]*\}/);
  if (!m) throw new TutorError('invalid_json');
  try { return JSON.parse(m[0]); } catch (e) { throw new TutorError('invalid_json'); }
}

// Transcribe lo que dijiste cuando el reconocimiento de Android no responde (solo en la app Android).
export const canTranscribe = () => usable().some(p => p.type === 'gemini');
export async function transcribe(wavB64) {
  for (const p of usable().filter(x => x.type === 'gemini')) for (const model of LLM_TYPES.gemini.models) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', signal: AbortSignal.timeout ? AbortSignal.timeout(9000) : undefined,
        headers: { 'x-goog-api-key': p.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ inlineData: { mimeType: 'audio/wav', data: wavB64 } }, { text: 'Transcribe literalmente lo que se dice en alemán en este audio, con los errores que tenga. No traduzcas, no corrijas, no completes ni añadas nada. Si no se oye ninguna voz clara, responde solo: [LEER]' }] }],
          generationConfig: { maxOutputTokens: 300, temperature: 0, ...(model.includes('flash-lite') ? { thinkingConfig: { thinkingLevel: 'minimal' } } : {}) },
        }),
      });
      if (!res.ok) continue;
      const d = await res.json();
      const t = ((d.candidates || [])[0]?.content?.parts || []).filter(x => x.text && !x.thought).map(x => x.text).join('').trim();
      return /\[LEER\]/i.test(t) ? '' : t;
    } catch (e) { /* siguiente modelo */ }
  }
  throw new TutorError('timeout');
}

// Prueba un servicio concreto desde Ajustes.
export async function testLlm(p) {
  const s = st(p); s.until = 0; s.reason = ''; saveState();
  const models = LLM_TYPES[p.type].models;
  const t0 = performance.now();
  for (let k = s.model || 0; k < models.length; k++) {
    try {
      const out = await ADAPTERS[p.type](p, models[k], { system: 'Responde en una palabra.', messages: [{ role: 'user', content: 'Sag Hallo.' }], maxTokens: 20, signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
      s.model = k; s.lastMs = Math.round(performance.now() - t0); saveState();
      return { ok: true, ms: s.lastMs, out };
    } catch (e) {
      const kind = e instanceof ProvError ? e.kind : 'transient';
      if (kind === 'model') continue;
      mark(p, kind, e.detail);
      return { ok: false, kind };
    }
  }
  mark(p, 'config', 'ningún modelo disponible');
  return { ok: false, kind: 'config' };
}

// Milisegundos hasta que algún servicio pausado vuelva a estar disponible (o null si ninguno vuelve pronto).
export function nextReadyIn(maxMs = 15000) {
  const now = Date.now();
  const w = settings.llmProviders.filter(p => p.enabled && p.key).map(p => (st(p).until || 0) - now).filter(ms => ms > 0 && ms <= maxMs);
  return w.length ? Math.min(...w) : null;
}

export function warmUp() { if (settings.llmProviders.some(p => p.type === 'anthropic')) loadSdk().catch(() => {}); }

export function errorText(e) {
  const c = e && e.code;
  return {
    no_key: 'Falta una clave para la IA del tutor. Añádela en Perfil › Voces y APIs.',
    all_keys_exhausted: 'Ningún servicio de IA responde ahora mismo (agotados o sin conexión). Revisa Perfil › Voces y APIs o inténtalo en un minuto.',
    timeout: 'El tutor tardó demasiado en responder. Pulsa reintentar.',
    invalid_json: 'La respuesta llegó incompleta. Pulsa reintentar.',
    aborted: 'Cancelado.',
  }[c] || 'No se pudo contactar con el tutor. Revisa tu conexión y pulsa reintentar.';
}
