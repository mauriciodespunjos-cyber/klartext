// Service worker: guarda la app en el teléfono para que abra al instante.
// Solo cachea los archivos propios; las llamadas a las APIs nunca pasan por aquí.
const VERSION = 'klartext-1.1.1';
const SHELL = ['./', 'index.html', 'css/styles.css', 'js/app.js', 'js/data.js', 'js/store.js', 'js/llm.js', 'js/tts.js', 'js/audio.js', 'js/stt.js', 'js/ui.js', 'js/version.js', 'js/native.js', 'js/transfer.js', 'js/vendor/anthropic-sdk-1.17.0.mjs', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const own = url.origin === self.location.origin;
  const cdn = url.hostname.endsWith('fonts.gstatic.com') || url.hostname === 'fonts.googleapis.com';
  if (!own && !cdn) return;
  // Archivos propios: primero la red (así cada mejora llega enseguida) y, si no hay red en 3 s, la copia guardada.
  // Fuentes: primero la caché.
  e.respondWith(caches.open(VERSION).then(async cache => {
    const hit = await cache.match(e.request, { ignoreSearch: own });
    const net = fetch(e.request).then(res => { if (res.ok) cache.put(e.request, res.clone()); return res; });
    if (!own) return hit || net;
    if (!hit) return net;
    return Promise.race([net.catch(() => hit), new Promise(r => setTimeout(() => r(hit), 3000))]);
  }));
});
