// Aadesh AI Global Hub Service Worker
const CACHE_NAME = 'aadesh-ai-v9';
const STATIC_ASSETS = [
  '/favicon.ico',
  '/icon.svg',
  '/favicon-48x48.png',
  '/favicon.png',
  '/favicon-192x192.png',
  '/apple-touch-icon.png',
  '/logo-512.png',
  '/maskable-icon-512x512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch(() => {});
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const reqUrl = event.request.url;
  const parsedUrl = new URL(reqUrl);
  const pathname = parsedUrl.pathname;

  // Skip non-GET, cross-origin backend calls (e.g. Vercel API), /api/ routes, and Vite dev/module requests
  if (
    event.request.method !== 'GET' ||
    !reqUrl.startsWith(self.location.origin) ||
    pathname.startsWith('/api/') ||
    pathname.startsWith('/src/') ||
    pathname.startsWith('/@') ||
    pathname.startsWith('/node_modules/') ||
    parsedUrl.searchParams.has('t') ||
    parsedUrl.searchParams.has('v') ||
    parsedUrl.searchParams.has('import')
  ) {
    return;
  }

  // Always network-first for HTML, navigation, and manifest.json so deployments never serve stale entrypoints or manifest metadata
  const acceptHeader = event.request.headers.get('accept') || '';
  const isNavigationOrHtml =
    event.request.mode === 'navigate' ||
    acceptHeader.includes('text/html') ||
    pathname === '/' ||
    pathname === '/about' ||
    pathname === '/ai-assistant-for-students' ||
    pathname === '/manifest.json' ||
    pathname.endsWith('/index.html') ||
    pathname.endsWith('.html');

  if (isNavigationOrHtml) {
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' })
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, copy);
            });
          }
          return networkResponse;
        })
        .catch(() =>
          caches.match(event.request).then((cached) => cached || (pathname === '/manifest.json' ? Response.error() : caches.match('/index.html')))
        )
    );
    return;
  }

  // Cache-first only for hashed immutable Vite bundle assets (never cache HTML fallbacks as JS/CSS)
  if (pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(event.request).then((cachedResponse) => {
        if (cachedResponse) {
          const cachedType = cachedResponse.headers.get('content-type') || '';
          if (!cachedType.includes('text/html')) {
            return cachedResponse;
          }
          // Evict corrupted cached HTML masquerading as asset
          caches.open(CACHE_NAME).then((cache) => cache.delete(event.request)).catch(() => {});
        }
        return fetch(event.request).then((networkResponse) => {
          const contentType = networkResponse?.headers?.get('content-type') || '';
          if (
            networkResponse &&
            networkResponse.status === 200 &&
            !contentType.includes('text/html')
          ) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, copy);
            });
          }
          return networkResponse;
        });
      })
    );
    return;
  }

  const isBrandOrIconAsset =
    STATIC_ASSETS.includes(pathname) ||
    pathname === '/og-image.jpg';

  if (!isBrandOrIconAsset) {
    return;
  }

  // Stale-while-revalidate for favicons and brand images so updates propagate cleanly without blocking offline use
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const cachedType = cachedResponse?.headers?.get('content-type') || '';
      const validCached = cachedResponse && !cachedType.includes('text/html') ? cachedResponse : undefined;
      if (cachedResponse && !validCached) {
        caches.open(CACHE_NAME).then((cache) => cache.delete(event.request)).catch(() => {});
      }

      const networkFetch = fetch(event.request)
        .then((networkResponse) => {
          const contentType = networkResponse?.headers?.get('content-type') || '';
          if (
            networkResponse &&
            networkResponse.status === 200 &&
            !contentType.includes('text/html')
          ) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, copy);
            });
          }
          return networkResponse;
        })
        .catch(() => validCached || Response.error());

      return validCached || networkFetch;
    })
  );
});
