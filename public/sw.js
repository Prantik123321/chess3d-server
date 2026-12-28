// Offline shell so computer play works without a network. API traffic is never cached.
const CACHE = "gambit-hall-v1";

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      cache.addAll(["/", "/icon.svg", "/engine/stockfish-19-lite-single.js", "/engine/stockfish-19-lite-single.wasm"]),
    ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  const immutable = url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/engine/");
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(event.request, { ignoreVary: true });
      if (immutable && hit) return hit;
      try {
        const response = await fetch(event.request);
        if (response.ok) cache.put(event.request, response.clone());
        return response;
      } catch (error) {
        if (hit) return hit;
        throw error;
      }
    })(),
  );
});
