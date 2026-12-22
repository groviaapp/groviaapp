/* Grovia Service Worker — Offline Shell, Prefetch Warm Cache & Cache-First Static Assets */
const CACHE_NAME = 'grovia-nova-v8';
const PREFETCH_CACHE = 'babagang-prefetch-v1';
const PREFETCH_TTL_MS = 15000;
const OFFLINE_URL = '/offline';

const PRECACHE_ASSETS = [
  '/css/style.css',
  '/css/color.css',
  '/js/functions.js',
  '/js/app-client.js',
  '/js/zuck-stories.js',
  '/vendor/bootstrap/dist/js/bootstrap.bundle.min.js',
  '/vendor/bootstrap-icons/bootstrap-icons.css',
  '/vendor/font-awesome/css/all.min.css',
  '/images/logo.svg',
  '/images/logo-dark.svg',
  '/images/logo-mark.svg',
  '/images/favicon.svg',
  '/images/pwa/icon-192.png',
  '/images/pwa/icon-512.png',
  '/manifest.webmanifest',
  '/offline',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== PREFETCH_CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_PREFETCH') {
    event.waitUntil(caches.delete(PREFETCH_CACHE));
  }
});

// Native Web Push notifications (Android/iOS PWA & Desktop browsers)
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'Grovia', body: event.data ? event.data.text() : 'You have a new notification' };
  }
  const title = payload.title || 'Grovia';
  const options = {
    body: payload.body || payload.message || 'You have a new notification on Grovia.',
    icon: payload.icon || '/images/pwa/icon-192.png',
    badge: payload.badge || '/images/pwa/icon-192.png',
    tag: payload.tag || undefined,
    data: { url: payload.url || '/notifications' },
    vibrate: [120, 60, 120],
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

// Open/focus the target page when a user taps a native mobile/desktop notification
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/notifications';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client) return client.navigate(targetUrl);
          return;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});

function isBypassPath(pathname) {
  return (
    pathname.startsWith('/api/')
    || pathname.startsWith('/includes/ajax/')
    || pathname.startsWith('/auth/')
    || pathname.startsWith('/admin')
    || pathname.startsWith('/admincp')
    || pathname.startsWith('/modcp')
    || pathname.startsWith('/pusher/')
    || pathname.startsWith('/upload')
    || pathname.startsWith('/media/')
    || pathname.startsWith('/sign-in')
    || pathname.startsWith('/sign-up')
    || pathname.startsWith('/signin')
    || pathname.startsWith('/signup')
    || pathname.startsWith('/signout')
  );
}

function isStaticAsset(pathname) {
  return (
    pathname.startsWith('/css/')
    || pathname.startsWith('/js/')
    || pathname.startsWith('/vendor/')
    || pathname.startsWith('/nova/')
    || pathname.startsWith('/content/themes/nova/')
    || pathname.startsWith('/includes/assets/')
    || pathname.startsWith('/node_modules/')
    || pathname.startsWith('/images/')
    || pathname.startsWith('/fonts/')
    || pathname === '/manifest.webmanifest'
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (isBypassPath(url.pathname)) return;

  if (req.headers.get('X-Babagang-Prefetch') === '1' && !isStaticAsset(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(PREFETCH_CACHE);
      const existing = await cache.match(url.href);
      if (existing) {
        const fetchedAt = Number(existing.headers.get('X-Babagang-Prefetched-At') || 0);
        if (Date.now() - fetchedAt <= PREFETCH_TTL_MS) {
          return new Response('', { status: 204 });
        }
      }
      try {
        const res = await fetch(url.href, { credentials: 'same-origin' });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (res.ok && !res.redirected && res.type === 'basic' && ct.includes('text/html')) {
          const headers = new Headers(res.headers);
          headers.set('X-Babagang-Prefetched-At', String(Date.now()));
          const body = await res.clone().arrayBuffer();
          await cache.put(url.href, new Response(body, { status: res.status, statusText: res.statusText, headers }));
        }
      } catch {
        // ignore prefetch failure
      }
      return new Response('', { status: 204 });
    })());
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const cache = await caches.open(PREFETCH_CACHE);
        const warm = await cache.match(url.href);
        if (warm) {
          const fetchedAt = Number(warm.headers.get('X-Babagang-Prefetched-At') || 0);
          cache.delete(url.href).catch(() => {});
          if (Date.now() - fetchedAt <= PREFETCH_TTL_MS) {
            return warm;
          }
        }
      } catch {
        // fallback to network
      }
      return fetch(req).catch(async () => {
        const cachedOffline = await caches.match(OFFLINE_URL);
        return cachedOffline || new Response('You are offline. Please reconnect to continue.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      });
    })());
    return;
  }

  if (isStaticAsset(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        }).catch(() => cached);
      })
    );
  }
});
