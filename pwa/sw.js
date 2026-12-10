const SHELL_CACHE = 'quran-karim-shell-v4';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    try {
      const shellRequest = new Request(self.registration.scope, { cache: 'reload' });
      const shellResponse = await fetch(shellRequest);
      if (shellResponse.ok) {
        await cache.put(shellRequest, shellResponse.clone());
        const html = await shellResponse.text();
        const paths = [...html.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css)(?:\?[^"']*)?)["']/g)]
          .map((match) => match[1]);
        const assets = [
          new URL('manifest.webmanifest', self.registration.scope).href,
          new URL('icon.svg', self.registration.scope).href,
          new URL('icon-192.png', self.registration.scope).href,
          new URL('icon-512.png', self.registration.scope).href,
          new URL('apple-touch-icon.png', self.registration.scope).href,
          new URL('adhkar.json', self.registration.scope).href,
          ...paths.map((path) => new URL(path, self.registration.scope).href),
        ];
        await Promise.all(assets.map(async (asset) => {
          const assetUrl = new URL(asset);
          if (assetUrl.origin !== self.location.origin) return;
          try {
            const response = await fetch(new Request(assetUrl.href, { cache: 'reload' }));
            if (response.ok && response.type !== 'opaque') await cache.put(assetUrl.href, response);
          } catch {
            // Continue installation when a nonessential icon or stylesheet is missing.
          }
        }));
      }
    } catch {
      // A later visit can fill the shell cache if the first install is offline.
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('quran-karim-shell-') && key !== SHELL_CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Media range requests must reach the network untouched: 206 responses cannot be cached.
  if (request.headers.has('range')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        const cache = await caches.open(SHELL_CACHE);
        await cache.put(self.registration.scope, response.clone());
        return response;
      } catch {
        const cache = await caches.open(SHELL_CACHE);
        return await cache.match(request) || await cache.match(self.registration.scope) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;

    const response = await fetch(request);
    if (response.status === 200 && response.type !== 'opaque') {
      await cache.put(request, response.clone());
    }
    return response;
  })());
});
