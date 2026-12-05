/* Market Compass offline app shell — compiled assets are injected during GitHub Actions.
   The service worker never caches financial API requests or any other cross-origin data.
   IndexedDB holds the encrypted vault independently of this static application cache. */
const CACHE = 'mc-offline-__BUILD_ID__';
const APP_SHELL = __PRECACHE_JSON__;
const OFFLINE_FIRST = '__NAVIGATION_POLICY__' === 'offline-first';
const APP_ROUTES = new Set(['', 'index.html', 'markets', 'debt', 'expenses', 'drafts', 'assistant', 'banks', 'build-tracker']);
const SHELL_URL = new URL('./index.html', self.registration.scope).href;
const STATIC_URLS = new Set(APP_SHELL.map(path=>new URL(path,self.registration.scope).href));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(APP_SHELL.map(path => new URL(path, self.registration.scope).href));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('mc-offline-') && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  if (url.pathname.includes('/api/') || url.pathname.includes('/auth/') || req.headers.has('Authorization')) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      // Personal's installed shell is independent of network reachability.
      // A connected radio is not evidence of usable internet. Keep the entire
      // document and its hashed chunks on the same installed release.
      const route = url.pathname.slice(scope.pathname.length).replace(/\/$/, '');
      if (OFFLINE_FIRST && APP_ROUTES.has(route)) {
        const cached = await caches.open(CACHE).then(cache => cache.match(SHELL_URL)).catch(() => undefined);
        if (cached) return cached;
        // Cold start without an installed shell: fail visibly rather than
        // waiting indefinitely for a black-holed cellular connection.
        const controller = new AbortController();
        let timer;
        try {
          const deadline = new Promise((_, reject) => {
            timer = setTimeout(() => { reject(new Error('Navigation timed out')); controller.abort(); }, 4000);
          });
          const live = await Promise.race([fetch(req, {cache:'no-store', signal:controller.signal}), deadline]);
          if (live.ok) return live;
        } catch { /* No installed shell and no usable network. */ }
        finally { clearTimeout(timer); }
        return new Response('Compass could not open its offline shell. Reconnect once to finish installing the app.', {status:503, headers:{'Content-Type':'text/plain; charset=utf-8'}});
      }
      // Preserve protected Finance gateway and non-app navigation behavior.
      try {
        const live = await fetch(req, { cache: 'no-store' });
        // Only the install transaction populates the versioned shell. A live
        // index from another release must never replace this cache's index.
        return live;
      } catch {
        return (await (await caches.open(CACHE)).match(SHELL_URL)) ||
          new Response('Market Compass could not open. Connect once to finish installing the offline shell.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
      }
    })());
    return;
  }
  // Exact build-time public allowlist only. Unknown GETs never enter cache,
  // including same-origin responses from private endpoints or imports.
  if(!STATIC_URLS.has(url.href))return;
  event.respondWith((async () => {
    const cache=await caches.open(CACHE);
    return (await cache.match(req))||fetch(req);
  })());
});


// The only push listener: privacy-preserving generic notifications.
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data?.json() || {}; } catch { /* fallback */ }
  event.waitUntil(self.registration.showNotification('Market Compass reminder', {
    body:'Open Market Compass to review your salary-cycle expenses.',
    tag: typeof data.tag==='string' ? data.tag.slice(0,80) : 'mc-reminder',
    icon:new URL('icons/icon-192.png',self.registration.scope).href,
    data:{url:new URL('expenses',self.registration.scope).href}
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target=new URL('expenses',self.registration.scope).href;
  event.waitUntil((async()=>{
    const windows=await clients.matchAll({type:'window',includeUncontrolled:true});
    const existing=windows.find(client=>client.url.startsWith(self.registration.scope));
    if(existing){await existing.navigate(target);return existing.focus();}
    return clients.openWindow(target);
  })());
});
