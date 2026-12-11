const CACHE_NAME = 'gbu-offline-assets-v4';

const PRECACHE_FONTS = [
  '/assets/brand/H56.jpg',
  '/fonts/font-manifest.json',
  '/fonts/pixelify-sans/pixelify-sans-latin.woff2',
  '/fonts/space-grotesk/space-grotesk-latin.woff2',
  '/fonts/space-mono/space-mono-latin-400.woff2',
  '/fonts/space-mono/space-mono-latin-700.woff2',
  '/fonts/space-mono/space-mono-latin-400-italic.woff2',
  '/fonts/space-mono/space-mono-latin-700-italic.woff2',
  '/fonts/plus-jakarta-sans/plus-jakarta-sans-latin.woff2',
  '/fonts/inter/inter-latin.woff2',
  '/fonts/dm-sans/dm-sans-latin.woff2',
  '/fonts/dm-serif-display/dm-serif-display-latin-400.woff2',
  '/fonts/dm-serif-display/dm-serif-display-latin-400-italic.woff2',
  '/fonts/italianno/italianno-latin.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_FONTS))
      .then(() => self.skipWaiting())
      .catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/')
  ) {
    return;
  }

  // Cache-first for local fonts and hashed production bundles
  if (
    url.pathname.startsWith('/fonts/') ||
    url.pathname.startsWith('/assets/')
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request).then((response) => {
            if (response && response.status === 200 && response.type === 'basic') {
              cache.put(request, response.clone()).catch(() => {});
            }
            return response;
          });
        })
      )
    );
    return;
  }

  // Network-first with offline cache fallback for navigation shell
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(request, copy).catch(() => {});
            });
          }
          return response;
        })
        .catch(() => caches.match(request).then((m) => m || caches.match('/index.html')))
    );
  }
});
