// IA del tutor: Claude por API, con streaming, tiempo límite y rotación de claves.
// El SDK oficial se carga la primera vez que hace falta.
import { settings } from './store.js';

// SDK oficial de Anthropic (v1.17.0) empaquetado en el propio repo: carga rápida y funciona sin depender de un CDN.
const SDK_URL = './vendor/anthropic-sdk-1.17.0.mjs';
let sdkPromise = null;
const loadSdk = () => (sdkPromise ||= import(SDK_URL).then(m => m.default || m.Anthropic));

const clients = new Map();
async function client(key) {
  const Anthropic = await loadSdk();
  if (!clients.has(key)) {
    // maxRetries 0: los reintentos y el cambio de clave los gestiona rotateKeys(), para no esperar dos veces.
    clients.set(key, new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 0, timeout: 45000 }));
  }
  return { c: clients.get(key), Anthropic };
}

// Estado de cada clave: agotada hasta cierta hora, o inválida.
const STATE_KEY = 'klartext.llmstate.v1';
const keyState = (() => { try { return JSON.parse(localStorage.getItem(STATE_KEY) || '{}'); } catch (e) { return {}; } })();
const saveKeyState = () => { try { localStorage.setItem(STATE_KEY, JSON.stringify(keyState)); } catch (e) {} };
const tag = k => k.slice(-6);
export function llmStatus() {
  return settings.llmKeys.map(k => ({ tag: tag(k), ...(keyState[tag(k)] || {}) }));
}
export function resetLlmStatus() { Object.keys(keyState).forEach(k => delete keyState[k]); saveKeyState(); }

export class TutorError extends Error {
  constructor(code, msg) { super(msg || code); this.code = code; }
}

function usableKeys() {
  const now = Date.now();
  return settings.llmKeys.filter(k => k && !((keyState[tag(k)] || {}).until > now));
}

function baseParams(system, maxTokens) {
  const model = settings.llmModel || 'claude-haiku-5-5';
  const p = {
    model,
    max_tokens: maxTokens,
    // Reglas fijas en el system, con caché de prompt para que cada turno llegue antes.
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    // Conversación rápida: esfuerzo bajo. En Haiku se apaga el razonamiento interno; en otros modelos no se admite apagarlo.
    output_config: { effort: 'low' },
  };
  if (model.includes('haiku')) p.thinking = { type: 'disabled' };
  return p;
}

// Clasifica el error para decidir: cambiar de clave, reintentar o rendirse.
function classify(err, Anthropic) {
  if (err instanceof TutorError) return err.code;
  if (Anthropic && err instanceof Anthropic.APIUserAbortError) return 'aborted';
  if (Anthropic && (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError)) return 'bad_key';
  if (Anthropic && err instanceof Anthropic.RateLimitError) return 'rate';
  if (Anthropic && err instanceof Anthropic.BadRequestError) {
    // Saldo agotado llega como 400; es el único caso en que conviene pasar a la siguiente clave.
    return /credit|balance|billing/i.test(err.message || '') ? 'no_credit' : 'bad_request';
  }
  if (Anthropic && (err instanceof Anthropic.InternalServerError || err instanceof Anthropic.APIConnectionError)) return 'transient';
  if (err && err.status >= 500) return 'transient';
  return 'transient';
}

function markKey(key, code) {
  const now = Date.now();
  const until = code === 'bad_key' ? now + 365 * 864e5 : code === 'no_credit' ? now + 6 * 36e5 : now + 60e3;
  keyState[tag(key)] = { until, reason: { bad_key: 'clave inválida', no_credit: 'sin saldo', rate: 'límite por minuto' }[code] || code };
  saveKeyState();
}

// Ejecuta fn(cliente) probando claves en orden. Un reintento extra para fallos pasajeros.
async function rotateKeys(fn, signal) {
  if (!settings.llmKeys.length) throw new TutorError('no_key');
  let keys = usableKeys();
  if (!keys.length) throw new TutorError('all_keys_exhausted');
  let transientLeft = 1, lastErr;
  for (let i = 0; i < keys.length; i++) {
    const { c, Anthropic } = await client(keys[i]);
    try {
      return await fn(c);
    } catch (err) {
      if (signal && signal.aborted) throw new TutorError('aborted');
      const code = classify(err, Anthropic);
      lastErr = err;
      if (code === 'aborted') throw new TutorError('aborted');
      if (code === 'bad_key' || code === 'no_credit' || code === 'rate') { markKey(keys[i], code); continue; }
      if ((code === 'transient' || code === 'timeout') && transientLeft-- > 0) { i--; continue; }
      if (code === 'refusal') throw err;
      throw new TutorError(code === 'timeout' ? 'timeout' : code, err && err.message);
    }
  }
  throw new TutorError('all_keys_exhausted', lastErr && lastErr.message);
}

// Streaming de texto. onText(textoCompletoHastaAhora) se llama con cada trozo.
// firstTokenMs: si no llega nada en ese tiempo, se cancela y se reintenta (evita el "escribiendo…" eterno).
export async function streamText({ system, messages, maxTokens = 600, onText, signal, firstTokenMs = 12000, totalMs = 40000 }) {
  return rotateKeys(async (c) => {
    const ac = new AbortController();
    const onOuter = () => ac.abort();
    if (signal) signal.addEventListener('abort', onOuter, { once: true });
    let gotFirst = false, timedOut = false;
    const t1 = setTimeout(() => { if (!gotFirst) { timedOut = true; ac.abort(); } }, firstTokenMs);
    const t2 = setTimeout(() => { timedOut = true; ac.abort(); }, totalMs);
    try {
      const stream = c.messages.stream({ ...baseParams(system, maxTokens), messages }, { signal: ac.signal });
      stream.on('text', (_d, snap) => { gotFirst = true; if (onText) onText(snap); });
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') throw new TutorError('refusal');
      return msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
    } catch (err) {
      if (timedOut && !(signal && signal.aborted)) throw new TutorError('timeout');
      throw err;
    } finally {
      clearTimeout(t1); clearTimeout(t2);
      if (signal) signal.removeEventListener('abort', onOuter);
    }
  }, signal);
}

// Llamada corta que devuelve JSON con forma fija (salidas estructuradas).
export async function askJSON({ system, prompt, schema, maxTokens = 1200, signal, timeoutMs = 20000 }) {
  return rotateKeys(async (c) => {
    const ac = new AbortController();
    const onOuter = () => ac.abort();
    if (signal) signal.addEventListener('abort', onOuter, { once: true });
    let timedOut = false;
    const t = setTimeout(() => { timedOut = true; ac.abort(); }, timeoutMs);
    try {
      const params = { ...baseParams(system || 'Responde solo con el JSON pedido.', maxTokens), messages: [{ role: 'user', content: prompt }] };
      if (schema) params.output_config = { ...params.output_config, format: { type: 'json_schema', schema } };
      const msg = await c.messages.create(params, { signal: ac.signal });
      if (msg.stop_reason === 'refusal') throw new TutorError('refusal');
      const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
      const m = text.match(/\{[\s\S]*\}/);
      if (!m) throw new TutorError('invalid_json');
      try { return JSON.parse(m[0]); } catch (e) { throw new TutorError('invalid_json'); }
    } catch (err) {
      if (timedOut && !(signal && signal.aborted)) throw new TutorError('timeout');
      throw err;
    } finally {
      clearTimeout(t);
      if (signal) signal.removeEventListener('abort', onOuter);
    }
  }, signal);
}

// Precarga el SDK en segundo plano para que el primer turno no espere la descarga.
export function warmUp() { if (settings.llmKeys.length) loadSdk().catch(() => {}); }

export function errorText(e) {
  const c = e && e.code;
  return {
    no_key: 'Falta tu clave de la API de Claude. Añádela en Perfil › Voces y APIs.',
    all_keys_exhausted: 'Todas tus claves de Claude están agotadas o no son válidas. Revisa Perfil › Voces y APIs.',
    timeout: 'El tutor tardó demasiado en responder. Pulsa reintentar.',
    refusal: 'El tutor no pudo responder a eso. Prueba con otra frase.',
    invalid_json: 'La respuesta llegó incompleta. Pulsa reintentar.',
    bad_request: 'La petición no fue aceptada. Revisa el modelo elegido en Perfil › Voces y APIs.',
    aborted: 'Cancelado.',
  }[c] || 'No se pudo contactar con el tutor. Revisa tu conexión y pulsa reintentar.';
}
