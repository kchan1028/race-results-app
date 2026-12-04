const cacheName = 'race-timing-shell-v1';
const origin = self.location.origin;

function isTimingPage(url) {
  return url.origin === origin && /^\/time\/[^/]+\/?$/.test(url.pathname) && !url.search;
}

function isStaticAsset(url) {
  return url.origin === origin && url.pathname.startsWith('/_next/static/');
}

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

async function fetchAndStore(cache, request) {
  const response = await fetch(request);
  if (response.ok && !response.redirected) {
    await cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'prime-timing-shell' || !event.source?.url || !Array.isArray(event.data.assets)) return;
  const source = new URL(event.source.url);
  const page = new URL(event.data.page, origin);
  if (source.origin !== origin || !isTimingPage(page)) return;

  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const response = await fetch(page);
    if (!response.ok || response.redirected) return;

    // A full navigation can need chunks that were absent from the client-side transition.
    const html = await response.clone().text();
    const shellAssets = Array.from(html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g), ([, url]) => url);
    const assets = new Set([...event.data.assets, ...shellAssets]);
    for (const value of assets) {
      const url = new URL(value, origin);
      if (isStaticAsset(url) && !await cache.match(url.href)) await fetchAndStore(cache, url.href);
    }
    await cache.put(page.href, response);
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate' && isTimingPage(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      try {
        return await fetch(request);
      } catch (error) {
        const saved = await cache.match(request);
        if (saved) return saved;
        throw error;
      }
    })());
  } else if (isStaticAsset(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      return (await cache.match(request)) ?? fetchAndStore(cache, request);
    })());
  }
});
