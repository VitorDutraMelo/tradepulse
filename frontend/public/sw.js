// TradePulse service worker (A.6, minimal; full PWA review in A.10).
//
// Rules:
// - API and market data (/api/, port 3001, other origins) are NEVER cached
//   or answered by the worker: an old response can never look current.
// - Hashed build assets (/assets/*) are immutable, so they are cached on first
//   use; this lets the shell open offline, where it shows that market data is
//   unavailable.
const CACHE_NAME = "tradepulse-v2-shell-v2";
const SHELL = ["/", "/manifest.webmanifest", "/tradepulse-icon.svg"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
  );
  self.clients.claim();
});

function isMarketData(url) {
  return url.pathname.startsWith("/api/") || url.port === "3001" || url.origin !== self.location.origin;
}

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== "GET" || isMarketData(url)) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("/")));
    return;
  }

  if (url.pathname.startsWith("/assets/") || SHELL.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then(
        cached =>
          cached ||
          fetch(request).then(response => {
            if (response.ok && url.pathname.startsWith("/assets/")) {
              const copy = response.clone();
              caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
            }
            return response;
          })
      )
    );
  }
});
