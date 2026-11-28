const CACHE = "sakshi-shell-v2";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const shell = await fetch("/", { cache: "reload" });
    if (!shell.ok) throw new Error("App shell unavailable");
    const html = await shell.clone().text();
    const assets = [...new Set(html.match(/(?<=["'])\/assets\/[^"' ]+/g) ?? [])];
    await cache.addAll(["/manifest.webmanifest", "/icon.svg", ...assets]);
    await cache.put("/", shell);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => (key === "sakshi-v1" || key.startsWith("sakshi-shell-")) && key !== CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) return response;
      } catch {}
      return (await caches.open(CACHE)).match("/").then((response) => response ?? Response.error());
    })());
  } else if (url.pathname.startsWith("/assets/") || ["/manifest.webmanifest", "/icon.svg"].includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })());
  }
});
