const SHELL_CACHE = 'noor-iphone-pwa-1.0.48-v2';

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
      .filter((key) => (key.startsWith('noor-iphone-pwa-') || key.startsWith('quran-karim-shell-')) && key !== SHELL_CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const range = request.headers.get('range');
  if (range) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      const hit = await cache.match(request.url);
      const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
      if ((!match || (!match[1] && !match[2]))) return fetch(request);
      if (!hit) {
        const headers = new Headers(request.headers);
        return fetch(new Request(request.url, {headers, credentials:'same-origin', cache:'no-store'}));
      }
      const blob = await hit.blob();
      const start = match[1] ? Number(match[1]) : Math.max(0, blob.size - Number(match[2]));
      const end = match[1] && match[2] ? Math.min(blob.size-1, Number(match[2])) : blob.size-1;
      if (start > end || start >= blob.size) return new Response(null, {status:416, headers:{'Content-Range':`bytes */${blob.size}`}});
      return new Response(blob.slice(start,end+1), {status:206,headers:{'Content-Range':`bytes ${start}-${end}/${blob.size}`,'Content-Length':String(end-start+1),'Content-Type':blob.type,'Accept-Ranges':'bytes'}});
    })());
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        const cache = await caches.open(SHELL_CACHE);
        if (response.ok && !response.redirected && response.headers.get('Content-Type')?.includes('text/html')) await cache.put(self.registration.scope, response.clone());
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
    if (response.status === 200 && !response.redirected && response.type !== 'opaque') {
      try { await cache.put(request, response.clone()); } catch { /* Storage pressure must not break online reading or playback. */ }
    }
    return response;
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'NOOR_CACHE_ALL' || !event.ports[0]) return;
  const port = event.ports[0];
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(SHELL_CACHE);
      const response = await fetch(new URL('noor-offline-index.json', self.registration.scope));
      if (!response.ok) throw Error('index');
      const index = await response.json();
      const paths = Object.values(index).flat();
      await self.navigator.storage?.persist?.().catch(() => false);
      let cursor = 0, done = 0;
      await Promise.all(Array.from({length:4}, async () => {
        while (cursor < paths.length) {
          const url = new URL(paths[cursor++], self.registration.scope);
          if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) throw Error('scope');
          if (!(await cache.match(url.href))) {
            const r = await fetch(url.href);
            if (!r.ok || r.redirected || r.headers.get('Content-Type')?.includes('text/html')) throw Error('asset');
            await cache.put(url.href, r);
          }
          if (++done % 10 === 0) port.postMessage({done,total:paths.length});
        }
      }));
      port.postMessage({complete:true});
    } catch (error) {port.postMessage({error:error?.name === 'QuotaExceededError' ? 'quota' : 'offline-cache-incomplete'});}
  })());
});
