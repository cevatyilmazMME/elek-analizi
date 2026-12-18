/* Elek Analizi service worker: uygulama dosyalarını önbelleğe alır, çevrimdışı çalışır. */
const CACHE = 'elek-analizi-v5';
const ASSETS = ['./', './index.html', './app.js', './manifest.webmanifest', './xlsx.mini.min.js', './jspdf.umd.min.js',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // Ağ öncelikli (güncellemeler hemen gelsin), ağ yoksa önbellek
  e.respondWith(fetch(e.request).then((r) => {
    if (r && r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((m) => m || caches.match('./index.html'))));
});
