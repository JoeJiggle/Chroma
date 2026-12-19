const CACHE = 'chroma-app-v1.3.0';
const FILES = [
  './', './index.html', './styles.css', './app.js', './palette.js', './exports.js', './storage.js', './i18n.js',
  './recolor.js', './recolor-editor.js', './recolor-worker.js', './recolor-processing.js', './recolor-png.js',
  './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png',
];
const allowed = new Set(FILES.map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES.map(path => new Request(path, { cache: 'reload' })))));
});
self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('chroma-app-') && key !== CACHE).map(key => caches.delete(key)))),
    self.clients.claim(),
  ]));
});
self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const shellUrl = new URL('./', self.registration.scope);
  const navigation = request.mode === 'navigate' && url.origin === shellUrl.origin &&
    [shellUrl.pathname, shellUrl.pathname + 'index.html'].includes(url.pathname);
  if (!navigation && !allowed.has(request.url)) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(navigation ? shellUrl.href : request);
    return cached || fetch(request);
  }));
});
