// vapidity._.drab service worker: app shell offline. Models are cached by the engines themselves.
const V = 'vdrab-shell-v3';
const SHELL = ['./', 'index.html', 'app.js', 'worker.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-512.png', 'vendor/kokoro.js', 'vendor/piper-phonemize.js', 'vendor/piper-voices.json'];
const CDN = /^https:\/\/(cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com)\//;
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('vdrab-shell') && k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = e.request.url;
  if (e.request.method !== 'GET') return;
  if (u.startsWith(self.location.origin)) {
    // network-first for the app itself so updates land; fall back to cache offline
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
  } else if (CDN.test(u)) {
    // runtimes, pdf.js, fonts: cache-first (pinned versions never change)
    e.respondWith(caches.open('vdrab-cdn').then(async c => { const hit = await c.match(e.request); if (hit) return hit; const r = await fetch(e.request); if (r.ok || r.type === 'opaque') c.put(e.request, r.clone()); return r; }));
  }
});
