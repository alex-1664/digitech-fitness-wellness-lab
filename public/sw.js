const CACHE = "digitech-app-shell-v8";
const ASSETS = [
  "/",
  "/login.html",
  "/js/login.js",
  "/member-login.html",
  "/member.html",
  "/js/member-login.js",
  "/js/member.js",
  "/manifest.webmanifest",
  "/admin.webmanifest",
  "/icons/digitech.svg"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key.startsWith("digitech-") && key !== CACHE)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  // Always use the live server for admin/member dashboards and never cache private records.
  if (url.pathname === "/dashboard.html" || url.pathname === "/member.html") {
    event.respondWith(fetch(request));
    return;
  }

  // Network-first: updates reach installed apps immediately; cache is only an offline fallback.
  event.respondWith(
    fetch(request).then(response => {
      if (response && response.ok && response.type === "basic") {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put(request, copy));
      }
      return response;
    }).catch(() => caches.match(request).then(hit => {
      if (hit) return hit;
      if (request.mode === "navigate") return caches.match("/login.html");
      return Response.error();
    }))
  );
});
