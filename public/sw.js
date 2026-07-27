const CACHE_NAME = "negao-dos-sinais-v12";
const APP_SHELL = [
  "/",
  "/index.html",
  "/styles.css?v=12",
  "/app.js?v=12",
  "/platforms.json",
  "/LOGO.png",
  "/icon-192.png",
  "/icon-512.png",
  "/PG_ICON.png",
  "/PROGRAMACTIC_ICON.png",
  "/TADA_ICON.png",
  "/wg_ICON.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== "GET" || url.pathname.startsWith("/.netlify/functions/")) {
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok && url.origin === self.location.origin) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => cached);

      return network || cached;
    })
  );
});
