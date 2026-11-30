/* Market Compass offline app shell — compiled assets are injected during GitHub Actions.
   The service worker never caches financial API requests or any other cross-origin data.
   IndexedDB holds the encrypted vault independently of this static application cache. */
const BUILD = '__BUILD_ID__';
const CACHE = 'mc-offline-__BUILD_ID__';
const APP_SHELL = __PRECACHE_JSON__;
const SHELL_URL = new URL('./index.html', self.registration.scope).href;

// Updates are staged in their own static cache. No vault or API data is touched.
let phase='downloading',done=0;
const status=()=>({type:'MC_UPDATE_STATUS',build:BUILD,phase,done,total:APP_SHELL.length});
async function announce(next){phase=next;const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});for(const client of windows)if(client.url.startsWith(self.registration.scope))client.postMessage(status());}
self.addEventListener('install',event=>{
 event.waitUntil((async()=>{
  try{
   await announce('downloading');
   const cache=await caches.open(CACHE);
   // One atomic addAll prevents an incomplete bundle from replacing a working one.
   await cache.addAll(APP_SHELL.map(path=>new URL(path,self.registration.scope).href));
   done=APP_SHELL.length;await announce('verifying');
   for(const path of APP_SHELL){
    const response=await cache.match(new URL(path,self.registration.scope).href);
    if(!response||!response.ok||response.redirected)throw Error('Incomplete static bundle');
    const mime=response.headers.get('Content-Type')||'';
    if(/\.js$/.test(path)&&!/(?:javascript|ecmascript)/i.test(mime)||/\.css$/.test(path)&&!mime.includes('text/css'))throw Error('Unexpected asset content');
   }
   const shell=await cache.match(SHELL_URL);
   if(!(await shell.text()).includes('name="mc-build" content="'+BUILD+'"'))throw Error('Build identity mismatch');
   await announce('waiting');
   // No automatic skipWaiting: the old app can still have unsaved edits.
  }catch(error){await announce('failed').catch(()=>{});throw error;}
 })());
});
self.addEventListener('message',event=>{
 if(event.data?.type==='MC_UPDATE_STATUS_REQUEST'){
  event.ports[0]?.postMessage(status());return;
 }
 if(event.data?.type!=='MC_UPDATE_APPLY'||event.data.build!==BUILD||!event.source?.url?.startsWith(self.registration.scope))return;
 event.waitUntil((async()=>{
  const windows=(await self.clients.matchAll({type:'window',includeUncontrolled:true})).filter(c=>c.url.startsWith(self.registration.scope));
  if(windows.length!==1||windows[0].id!==event.source.id){event.ports[0]?.postMessage({ok:false,reason:'other-windows'});return;}
  event.ports[0]?.postMessage({ok:true});await announce('activating');await self.skipWaiting();
 })());
});
self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
  // Retain older static caches: another tab can open during activation.
  // Never delete IndexedDB or any financial storage here.
  await announce('activating');await self.clients.claim();await announce('active');
 })());
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  if(url.pathname===new URL('deployment-status.json',scope).pathname)return; // Never cache release telemetry.
  if (url.pathname.includes('/api/') || url.pathname.includes('/auth/') || req.headers.has('Authorization')) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const live = await fetch(req, { cache: 'no-store' });
        if (live.ok && !live.redirected && live.url.startsWith(scope.origin + scope.pathname) &&
            live.headers.get('Content-Type')?.includes('text/html')) {
          // Cloudflare Access can return an HTML login page; do not poison the
          // offline app shell cache with that page when a session expires.
          const html = await live.clone().text();
          if (['Market Compass','Compass Personal','Compass Financial Advisor'].some(title => html.includes('<title>'+title+'</title>')) && html.includes('id="root"')) {
            if(!html.includes('name="mc-build" content="'+BUILD+'"')) return (await (await caches.open(CACHE)).match(SHELL_URL)) || live;
            const cache = await caches.open(CACHE);
            await cache.put(SHELL_URL, live.clone());
          }
        }
        return live;
      } catch {
        return (await (await caches.open(CACHE)).match(SHELL_URL)) ||
          new Response('Market Compass could not open. Connect once to finish installing the offline shell.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
      }
    })());
    return;
  }
  // Immutable content-hashed JS/CSS assets and icons use cache-first. A new build
  // installs a new cache atomically, then removes old asset versions.
  event.respondWith((async () => {
    const cached = await (await caches.open(CACHE)).match(req) || await caches.match(req);
    if (cached) return cached;
    const live = await fetch(req);
    if (live.ok && !live.redirected && live.type === 'basic' &&
        !live.headers.get('Content-Type')?.includes('text/html') &&
        !url.pathname.endsWith('/sw.js') &&
        (url.pathname.includes('/assets/') || /\.(?:png|svg|webp|woff2|css|js)$/.test(url.pathname))) {
      const cache = await caches.open(CACHE);
      await cache.put(req, live.clone());
    }
    return live;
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
