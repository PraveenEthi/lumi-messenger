// Lumi service worker: makes the app installable and loads the app shell fast.
// Live data (/api, /socket.io) always goes to the network.
const CACHE = 'lumi-shell-v1';
const SHELL = ['/', '/js/lumi-client.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon.svg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/socket.io')) return;
  // Uploaded media never changes: serve from cache after the first view
  if (url.pathname.startsWith('/_blob/') && !e.request.headers.has('range')) {
    e.respondWith(caches.open('lumi-media-v1').then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.status === 200 && (res.headers.get('content-type') || '').startsWith('image/')) c.put(e.request, res.clone());
      return res;
    }));
    return;
  }
  // App files: network first so updates show up, cache as a fallback
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) caches.open(CACHE).then(c => c.put(e.request, res.clone()));
    return res;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('/'))));
});
