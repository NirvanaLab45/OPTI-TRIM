// OPTI-TRIM service worker (generated at build time by vite.config.ts; do not edit
// dist/sw.js). Caches every built file on install so the app works offline,
// including the WebAssembly engine and its workers. Each build gets its own cache.
const VERSION = __VERSION__;
const FILES = __FILES__;
const CACHE = `opti-trim-${VERSION}`;
const url = (path) => new URL(path, self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map(url))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('opti-trim-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // Pages: network first so updates arrive; the cached app when offline.
    event.respondWith(
      fetch(req).catch(() => caches.match(url('index.html'), { cacheName: CACHE, ignoreVary: true }).then((r) => r || caches.match(url('./'), { ignoreVary: true }))),
    );
    return;
  }
  // Built files have content hashes in their names: cache first.
  event.respondWith(
    caches.match(req, { cacheName: CACHE, ignoreVary: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
