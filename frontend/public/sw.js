// UniStudy Service Worker v1.2.0
const CACHE_NAME = 'unistudy-pwa-v1.2.0';
const RSC_CACHE_NAME = 'unistudy-rsc-v1.2.0';
const SLIDE_CACHE_NAME = 'unistudy-slides-v1';

const PRECACHE_ASSETS = [
  '/offline',
  '/favicon.svg',
  '/favicon.ico',
  '/icon.png',
  '/apple-icon.png',
  '/brand/logo-icon.svg',
  '/brand/logo-icon-reversed.svg',
  '/brand/logo-primary.svg',
  '/brand/logo-primary-reversed.svg',
];

const DASHBOARD_SHELL_ROUTES = [
  '/dashboard',
  '/dashboard/courses',
  '/dashboard/past-papers',
  '/dashboard/calculator',
  '/dashboard/exam-areas',
  '/dashboard/calendar',
  '/dashboard/lectures',
  '/dashboard/chat',
];

function isRscRequest(request, url) {
  return (
    request.headers.get('RSC') === '1' ||
    url.searchParams.has('_rsc') ||
    request.headers.get('Next-Router-State-Tree') !== null
  );
}

// Install: precache critical assets & activate immediately
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
      .catch((err) => {
        console.warn('[SW] Precache notice:', err);
      })
  );
});

// Activate: purge stale caches and claim clients
self.addEventListener('activate', (event) => {
  const keep = new Set([CACHE_NAME, RSC_CACHE_NAME, SLIDE_CACHE_NAME]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (!keep.has(key)) {
              return caches.delete(key);
            }
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

// Fetch event: resilient network-first navigation, RSC caching, and offline app shell fallback
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only handle HTTP/HTTPS GET requests
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!url.protocol.startsWith('http')) return;
  if (url.origin !== self.location.origin && !url.hostname.includes('cloudinary.com')) {
    return;
  }

  // 1. Navigation requests (HTML pages)
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const controller = new AbortController();
          // Give authenticated SSR routes ample time (12s) unless browser already reports offline
          const timeoutMs = self.navigator && self.navigator.onLine === false ? 1200 : 12000;
          const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

          const networkResponse = await fetch(request, {
            signal: controller.signal,
          });
          clearTimeout(timeoutId);

          if (networkResponse && networkResponse.status === 200) {
            const cache = await caches.open(CACHE_NAME);
            cache.put(request, networkResponse.clone()).catch(() => {});
            // Also index under pathname without query params for ?tab=... / ?courseId=... offline matches
            if (url.search) {
              cache.put(new Request(url.origin + url.pathname), networkResponse.clone()).catch(() => {});
            }
          }

          return networkResponse;
        } catch {
          // Exact match first, then match ignoring search query (?tab=graph, etc.)
          const exactMatch = await caches.match(request);
          if (exactMatch) return exactMatch;

          const pathMatch = await caches.match(request, { ignoreSearch: true });
          if (pathMatch) return pathMatch;

          // If navigating inside /dashboard offline and that exact route wasn't visited yet,
          // serve the cached /dashboard shell so Dexie/localStorage offline workspace loads seamlessly.
          if (url.pathname.startsWith('/dashboard')) {
            const dashboardShell = await caches.match('/dashboard', { ignoreSearch: true });
            if (dashboardShell) return dashboardShell;
          }

          // Last-resort offline notice screen
          const offlinePage = await caches.match('/offline', { ignoreSearch: true });
          if (offlinePage) return offlinePage;

          return new Response(
            `<!DOCTYPE html>
            <html lang="en">
              <head>
                <meta charset="utf-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1" />
                <title>Offline — UniStudy</title>
                <style>
                  body { font-family: system-ui, -apple-system, sans-serif; background: #00004E; color: #FFF; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; text-align: center; }
                  .box { max-width: 400px; padding: 28px; border: 1px solid rgba(255,255,255,0.14); border-radius: 14px; background: rgba(255,255,255,0.04); }
                  h1 { font-size: 18px; color: #D89A06; margin: 0 0 8px; }
                  p { font-size: 13px; opacity: 0.82; line-height: 1.5; margin: 0 0 18px; }
                  button { background: #D89A06; color: #00004E; border: none; font-weight: 700; padding: 10px 18px; border-radius: 8px; cursor: pointer; font-size: 13px; }
                </style>
              </head>
              <body>
                <div class="box">
                  <h1>Offline Mode Unavailable</h1>
                  <p>This page has not been cached locally yet. Reconnect once to sync your workspace for offline access.</p>
                  <button onclick="window.location.reload()">Retry Connection</button>
                </div>
              </body>
            </html>`,
            {
              headers: { 'Content-Type': 'text/html' },
              status: 503,
            }
          );
        }
      })()
    );
    return;
  }

  // 2. Next.js App Router RSC payload requests (client-side <Link> transitions)
  if (isRscRequest(request, url)) {
    event.respondWith(
      (async () => {
        try {
          const controller = new AbortController();
          const timeoutMs = self.navigator && self.navigator.onLine === false ? 1200 : 10000;
          const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
          const networkResponse = await fetch(request, { signal: controller.signal });
          clearTimeout(timeoutId);

          if (networkResponse && networkResponse.status === 200) {
            const cache = await caches.open(RSC_CACHE_NAME);
            cache.put(request, networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch {
          const cachedExact = await caches.match(request, { cacheName: RSC_CACHE_NAME });
          if (cachedExact) return cachedExact;
          const cachedPath = await caches.match(request, { cacheName: RSC_CACHE_NAME, ignoreSearch: true });
          if (cachedPath) return cachedPath;
          return new Response('', { status: 504, statusText: 'Offline RSC miss' });
        }
      })()
    );
    return;
  }

  // 3. Static Next.js chunks, fonts, and local images (Cache-first with Stale-While-Revalidate)
  const isStaticAsset =
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/brand/') ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.ico') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.js');

  if (isStaticAsset) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const fetchPromise = fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const copy = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
            }
            return networkResponse;
          })
          .catch(() => cached);

        return cached || fetchPromise;
      })
    );
    return;
  }

  // 4. API GET endpoints: Network-first with cached fallback
  if (url.pathname.startsWith('/api/')) {
    if (request.method !== 'GET') return;

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // 5. Cloudinary / external slide images — Cache-first (served from SLIDE_CACHE_NAME)
  const isSlideImage =
    url.hostname.includes('res.cloudinary.com') ||
    url.hostname.includes('cloudinary.com');

  if (isSlideImage && request.method === 'GET') {
    event.respondWith(
      caches.match(request, { cacheName: SLIDE_CACHE_NAME }).then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const copy = networkResponse.clone();
              caches.open(SLIDE_CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
            }
            return networkResponse;
          })
          .catch(() => cached);
      })
    );
  }
});

// Client messaging: warm authenticated dashboard routes and slide assets
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (event.data && event.data.type === 'WARM_DASHBOARD_ROUTES') {
    const routes = Array.isArray(event.data.payload?.routes) && event.data.payload.routes.length > 0
      ? event.data.payload.routes
      : DASHBOARD_SHELL_ROUTES;
    event.waitUntil(
      caches.open(CACHE_NAME).then(async (cache) => {
        for (const route of routes) {
          try {
            const existing = await cache.match(route, { ignoreSearch: true });
            if (existing) continue;
            const res = await fetch(route, { credentials: 'same-origin' });
            if (res.ok && !res.redirected) {
              await cache.put(route, res);
            }
          } catch {
            // Skip failed route warm silently
          }
        }
      }).catch(() => {})
    );
    return;
  }

  // Offline downloader asks SW to cache a slide image URL in SLIDE_CACHE_NAME
  if (event.data && event.data.type === 'CACHE_SLIDE_IMAGE') {
    const imageUrl = event.data.payload?.url;
    if (imageUrl) {
      caches.open(SLIDE_CACHE_NAME).then((cache) => {
        fetch(imageUrl, { credentials: 'omit' })
          .then((res) => { if (res.ok) cache.put(imageUrl, res); })
          .catch(() => {});
      }).catch(() => {});
    }
  }
});
