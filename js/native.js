// Puente con la app Android (android/). En la web, isNative es false y nada de esto se usa.
const N = window.KlartextNative || null;
export const isNative = !!N;
export const native = N;

let seq = 0;
const waiting = new Map();      // id → función que recibe los eventos de esa petición
const subs = {};                // tipo → función (action, import, background, resume)
export const onNative = (type, fn) => { subs[type] = fn; };
if (isNative) window.__kl = o => { const w = o.id != null && waiting.get(o.id); if (w) w(o); else if (subs[o.type]) subs[o.type](o); };

export function askMic() {
  return new Promise(res => { const id = ++seq; waiting.set(id, o => { waiting.delete(id); res(o.mic); }); N.permissions(id); });
}

// ---------- escuchar ----------
export function nativeListen({ silenceMs, endMs, canTranscribe }, on) {
  const id = ++seq;
  waiting.set(id, o => { if (o.type === 'final' || o.type === 'audio' || o.type === 'error') waiting.delete(id); on(o); });
  N.listen(id, silenceMs, endMs, canTranscribe);
  return { stop: () => N.stopListen(), abort: () => { if (waiting.delete(id)) N.abortListen(); } };
}

// ---------- voz del teléfono ----------
export function nativeSay({ text, voice, pitch, rate, volume }, signal) {
  return new Promise(res => {
    const id = ++seq;
    const done = () => { clearTimeout(t); waiting.delete(id); res(); };
    const t = setTimeout(done, 6000 + text.length * 130);
    waiting.set(id, done);
    if (signal) signal.addEventListener('abort', () => { N.stopSay(); done(); }, { once: true });
    N.say(id, text, voice, pitch, rate, volume);
  });
}

// ---------- peticiones que un navegador no puede hacer (CORS) ----------
export function nativeFetch(url, { headers, body, signal }) {
  return new Promise((resolve, reject) => {
    const id = ++seq; let ctl, started = false;
    const fail = e => { waiting.delete(id); if (started) { try { ctl.error(e); } catch (x) {} } else reject(e); };
    const stream = new ReadableStream({ start(c) { ctl = c; } });
    waiting.set(id, o => {
      if (o.status) { started = true; resolve(new Response(stream, { status: o.status })); }
      else if (o.data) ctl.enqueue(Uint8Array.from(atob(o.data), c => c.charCodeAt(0)));
      else if (o.end) { waiting.delete(id); ctl.close(); }
      else fail(new TypeError(o.error || 'red'));
    });
    if (signal) signal.addEventListener('abort', () => { if (waiting.has(id)) { N.httpAbort(id); fail(new DOMException('abort', 'AbortError')); } }, { once: true });
    N.http(id, JSON.stringify({ url, headers, body }));
  });
}
