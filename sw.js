const CACHE_NAME = "still-study-timer-v27";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css?v=27",
  "./app.js?v=26",
  "./friends.js?v=20",
  "./friends-config.js",
  "./manifest.webmanifest",
  "./icons/timer.svg",
  "./icons/timer-192.png",
  "./icons/timer-512.png",
  "./icons/timer-180.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
    ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || new URL(event.request.url).origin !== self.location.origin) {
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (!response.ok) {
          return response;
        }
        return caches.open(CACHE_NAME)
          .then((cache) => cache.put(event.request, response.clone()))
          .then(() => response)
          .catch((error) => {
            console.error("Could not cache network response", error);
            return response;
          });
      })
      .catch((networkError) =>
        caches.match(event.request).then((cached) => {
          if (cached) {
            return cached;
          }
          if (event.request.mode === "navigate") {
            return caches.match("./index.html").then((offlinePage) => offlinePage || Promise.reject(networkError));
          }
          return Promise.reject(networkError);
        }),
      ),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          return client.focus();
        }
      }
      if (typeof self.clients.openWindow === "function") {
        return self.clients.openWindow("./");
      }
      return undefined;
    }),
  );
});
