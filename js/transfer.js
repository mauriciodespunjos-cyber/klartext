// Pasar el progreso y las claves de la web a la app Android.
// Los datos viajan dentro del propio teléfono (enlace klartext://), nunca por internet.
export const APP_PACKAGE = 'app.klartext';
export const WEB_URL = 'https://mauriciodespunjos-cyber.github.io/klartext/';
const SKIP = new Set(['klartext.prep.v1', 'klartext.session.v1']); // se regeneran solos

async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
const toB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const fromB64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

export async function packAll() {
  const data = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('klartext.') && !SKIP.has(k)) data[k] = localStorage.getItem(k); }
  return toB64(await pipe(new TextEncoder().encode(JSON.stringify(data)), new CompressionStream('gzip')));
}
export const appLink = packed => `intent://import#${packed}#Intent;scheme=klartext;package=${APP_PACKAGE};end`;

// Devuelve los datos ya comprobados, o null si no son una copia de Klartext.
export async function unpack(packed) {
  try {
    const o = JSON.parse(new TextDecoder().decode(await pipe(fromB64(packed), new DecompressionStream('gzip'))));
    const out = {};
    for (const [k, v] of Object.entries(o)) if (k.startsWith('klartext.') && !SKIP.has(k) && typeof v === 'string') { if (v[0] === '{') JSON.parse(v); out[k] = v; }
    return out['klartext.v1'] ? out : null;
  } catch (e) { return null; }
}
export function applyAll(data) { for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v); }
