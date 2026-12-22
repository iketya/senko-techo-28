/* This cache contains the public recruiting directory and comparison pages only. */
const cachePrefix = 'senko-techo-public-';
const cacheName = cachePrefix + '__SENKO_CACHE_VERSION__';
const types = new Map([
  ['/', ['text/html']], ['/compare', ['text/html']], ['/diagnosis',['text/html']], ['/diagnosis.js',['text/javascript','application/javascript']], ['/diagnosis.css',['text/css']],
  ['/data.json', ['application/json']], ['/comparison-data.json', ['application/json']],
  ['/app.js', ['text/javascript','application/javascript']], ['/compare.js', ['text/javascript','application/javascript']],
  ['/pwa.js', ['text/javascript','application/javascript']],
  ['/booking-calendar.js',['text/javascript','application/javascript']],
  ['/booking-calendar.css',['text/css']], ['/booking-editor.css',['text/css']], ['/booking-attachments.css',['text/css']],
  ['/style.css', ['text/css']], ['/mobile.css', ['text/css']], ['/compare.css', ['text/css']], ['/pwa.css', ['text/css']],
  ['/planner.webp', ['image/webp']], ['/icon.svg', ['image/svg+xml']],
  ['/manifest.webmanifest', ['application/manifest+json','application/json']],
  ['/icon-192.png', ['image/png']], ['/icon-512.png', ['image/png']],
  ['/icon-maskable-512.png', ['image/png']], ['/apple-touch-icon.png', ['image/png']]
]);
const dataPaths = new Set(['/data.json','/comparison-data.json']);
const shellPaths = new Set(['/','/compare','/diagnosis']);
const resolvePath = path => path === '/diagnosis.html' ? '/diagnosis' : path === '/index.html' ? '/' : path === '/compare.html' ? '/compare' : path;
const cacheKey = path => new URL(path, self.location.origin).href;
const isErrorStatus = status => status >= 500 && status <= 599;

function publicResponse(path, response) {
  const mime = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  const policy = (response.headers.get('Cache-Control') || '').toLowerCase();
  if (response.status !== 200 || response.redirected || response.type === 'opaque' ||
      response.headers.get('X-Senko-Offline') !== 'public-v1' ||
      /(?:^|,)\s*(?:private|no-store)\b/.test(policy) || !types.get(path).includes(mime)) return false;
  if (!response.url) return false;
  const url = new URL(response.url);
  return url.origin === self.location.origin && resolvePath(url.pathname) === path;
}
async function cacheCopy(path, response) {
  if (!publicResponse(path, response)) return null;
  if (dataPaths.has(path)) {
    let payload;
    try { payload = await response.clone().json(); } catch { return null; }
    if (!payload || typeof payload.checked !== 'string') return null;
    if (path === '/data.json' && !(Array.isArray(payload.companies) && Array.isArray(payload.jobs))) return null;
    if (path === '/comparison-data.json' && !(payload.records && typeof payload.records === 'object' && !Array.isArray(payload.records))) return null;
  }
  // Drop cookies, Vary, and other request-dependent metadata from stored copies.
  const headers = new Headers();
  for (const name of ['Content-Type','Content-Language','Referrer-Policy','Content-Security-Policy','X-Content-Type-Options','X-Robots-Tag']) {
    if (response.headers.has(name)) headers.set(name, response.headers.get(name));
  }
  headers.set('X-Senko-Cached-At', new Date().toISOString());
  return new Response(response.clone().body, {headers});
}
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    // Keep the previous complete version if this installation is interrupted.
    const results = await Promise.allSettled([...types.keys()].map(async path => {
      const r = await fetch(cacheKey(path), {cache:'reload', credentials:'same-origin', redirect:'error'});
      const copy = await cacheCopy(path, r);
      if (!copy) throw new Error('Public offline asset unavailable: ' + path);
      await cache.put(cacheKey(path), copy);
    }));
    if (results.some(r => r.status === 'rejected')) {
      await caches.delete(cacheName);
      throw new Error('The offline download was interrupted.');
    }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(cachePrefix) && name !== cacheName).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function tellClient(id, path, offline, cachedAt) {
  if (!id || !dataPaths.has(path)) return;
  try {
    const client = await self.clients.get(id);
    if (client) client.postMessage({type:'senko-offline-data', path, offline, cachedAt});
  } catch { /* A navigating page can disappear before the response arrives. */ }
}
function offlinePage(es) {
  const title = es ? 'ESノートの利用には通信が必要です' : '選考手帖を読み込めません';
  const note = es ? '接続が戻ったらESノートを開いてください。募集一覧と企業比較は保存済みの情報を表示できます。' : '通信できる場所で一度開くと、公開情報を端末に保存できます。';
  const html = '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="theme-color" content="#244db7"><title>'+title+' | 選考手帖</title><style>body{margin:0;background:#f7f8fa;color:#182540;font:16px/1.8 system-ui,sans-serif}main{max-width:32rem;margin:12vh auto;padding:1.5rem}h1{font-size:1.45rem}a{color:#244db7;margin-right:1rem}</style><main><strong>選考手帖</strong><h1>'+title+'</h1><p>'+note+'</p><a href="/">募集一覧</a><a href="/compare">企業比較</a></main></html>';
  return new Response(html, {status:503, headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex'}});
}
async function publicFetch(event, path) {
  let live;
  try { live = await fetch(event.request); } catch { /* A disconnected device can use the last good response. */ }
  if (live && !isErrorStatus(live.status)) {
    try {
      const copy = await cacheCopy(path, live);
      if (copy) {
        const cachedAt = copy.headers.get('X-Senko-Cached-At');
        const cache = await caches.open(cacheName);
        await cache.put(cacheKey(path),copy);
        await tellClient(event.clientId,path,false,cachedAt);
      }
    } catch { /* Cache quotas and disabled storage must not interrupt a live response. */ }
    return live;
  }
  try {
    const cache = await caches.open(cacheName);
    const saved = await cache.match(cacheKey(path));
    if (saved) {
      if (!dataPaths.has(path)) return saved;
      const headers = new Headers(saved.headers);
      headers.set('X-Senko-Data-Source','offline');
      await tellClient(event.clientId,path,true,headers.get('X-Senko-Cached-At'));
      return new Response(saved.body,{headers});
    }
  } catch { /* Use an uncached error response if storage is unavailable. */ }
  return live || (shellPaths.has(path) ? offlinePage(false) : Response.error());
}
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('Authorization') || request.headers.has('OAI-Sites-Authorization') || request.headers.has('Range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = resolvePath(url.pathname);
  if ((path === '/es' || path === '/es.html') && request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => offlinePage(true)));
    return;
  }
  if (!types.has(path)) return;
  if (shellPaths.has(path)) {
    if (request.mode !== 'navigate') return;
    const allowed = path === '/compare' ? ['c','add','source'] : ['source'];
    if ([...url.searchParams.keys()].some(k => !allowed.includes(k))) return;
  } else if (url.search) return;
  event.respondWith(publicFetch(event,path));
});
