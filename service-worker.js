// Офлайн-кеш. При изменении файлов приложения увеличь VERSION.
const VERSION = 'v1';
const CACHE = 'poker-trener-' + VERSION;
const SHELL = [
  './', 'index.html', 'app.js', 'core.js', 'storage.js', 'styles.css', 'manifest.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/icon-512-maskable.png',
];
const DATA = ['data/ranges.json', 'data/rules.json', 'data/spots.json', 'data/postflop.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.concat(DATA))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('poker-trener-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // data/*.json — сначала сеть (чтобы обновления файлов подхватывались), без сети — кеш
  if (url.pathname.includes('/data/')) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || new Response('null', { status: 404 }))),
    );
    return;
  }
  // оболочка приложения — сначала кеш, в фоне обновляем
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const net = fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
          return res;
        })
        .catch(() => cached || caches.match('index.html'));
      return cached || net;
    }),
  );
});
