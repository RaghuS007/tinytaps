// TinyTaps service worker.
// Bump CACHE whenever the precache list or caching strategy changes.
const CACHE = 'tinytaps-v13';

// Real files only. The server (.htaccess) also serves clean URLs (/play, /tips, /about)
// by internal rewrite — no redirects — so precaching never hits a 301.
const ASSETS = [
  '/', '/index.html', '/play.html', '/games.html', '/tips.html', '/about.html',
  '/manifest.json', '/icon-192.png', '/icon-512.png'
];

const CLEAN = { '/play': '/play.html', '/games': '/games.html', '/tips': '/tips.html', '/about': '/about.html' };

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function cacheKey(url) {
  const p = url.pathname.replace(/\/+$/, '') || '/';
  return CLEAN[p] || p;
}

function saveOk(key, res) {
  // Only cache complete, same-origin, non-redirected successes.
  if (res && res.status === 200 && res.type === 'basic' && !res.redirected) {
    const copy = res.clone();
    caches.open(CACHE).then(c => c.put(key, copy));
  }
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // never touch the presence worker

  const key = cacheKey(url);

  // Pages: network-first so new deploys appear immediately; cache is the offline fallback.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then(res => saveOk(key, res))
        .catch(() => caches.match(key).then(hit => hit || caches.match('/play.html')))
    );
    return;
  }

  // Static assets: cache-first, populate on miss.
  e.respondWith(
    caches.match(key).then(hit => hit || fetch(req).then(res => saveOk(key, res)))
  );
});
