const CACHE_NAME = 'nexus-shell-2026.12.29.18';
const OWNED_CACHE_PREFIX = 'nexus-';
const PRECACHE = [
  './', './index.html', './manifest.json', './preview-frame.html', './sw.js',
  './css/style.css',
  './js/app.js', './js/ai.js', './js/config.js', './js/exporter.js', './js/storage.js',
  './vendor/purify-3.5.2.es.mjs', './vendor/gsap-3.12.5.min.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png',
  './fonts/inter-400-latin.woff2', './fonts/inter-500-latin.woff2', './fonts/inter-600-latin.woff2', './fonts/inter-700-latin.woff2',
  './fonts/source-serif-4-400-latin.woff2', './fonts/source-serif-4-600-latin.woff2',
  './fonts/jetbrains-mono-400-latin.woff2', './fonts/jetbrains-mono-500-latin.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const urls = PRECACHE.map((path) => new URL(path, self.registration.scope).href);
    await cache.addAll(urls);
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(OWNED_CACHE_PREFIX) && name !== CACHE_NAME).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }
        return response;
      } catch (_) {
        const cached = await caches.match(request) || await caches.match(new URL('./index.html', self.registration.scope).href);
        if (cached) return cached;
        return Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
      return response;
    } catch (_) {
      return Response.error();
    }
  })());
});
