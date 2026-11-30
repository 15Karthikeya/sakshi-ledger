const CACHE = "sakshi-shell-__BUILD_ID__";

function validAsset(url, response) {
  if (!response.ok || response.redirected) return false;
  const type = (response.headers.get("content-type") || "").toLowerCase();
  if (/\.js(?:\?|$)/.test(url)) return /(?:javascript|ecmascript)/.test(type);
  if (/\.css(?:\?|$)/.test(url)) return type.includes("text/css");
  if (/\.svg(?:\?|$)/.test(url)) return type.includes("image/svg+xml");
  if (/\.webmanifest(?:\?|$)/.test(url)) return /(?:json|manifest)/.test(type);
  return !type.includes("text/html");
}
async function cacheShell(shell) {
  if (!shell.ok || !shell.headers.get("content-type")?.includes("text/html"))
    throw new Error("Invalid shell");
  const html = await shell.clone().text();
  const assets = [...new Set(html.match(/(?<=["'])\/assets\/[^"' ]+/g) ?? [])];
  if (!assets.some((url) => url.endsWith(".js")))
    throw new Error("Shell has no scripts");
  const ready = await Promise.all(
    [...assets, "/manifest.webmanifest", "/icon.svg", "/welcome-worker.jpg"].map(async (url) => {
      const response = await fetch(url, { cache: "reload" });
      if (!validAsset(url, response)) throw new Error("Invalid asset");
      // Fully consume bodies before making any cache changes.
      const blob = await response.blob();
      return [
        url,
        new Response(blob, {
          status: response.status,
          headers: response.headers,
        }),
      ];
    }),
  );
  const cache = await caches.open(CACHE);
  for (const [url, response] of ready) await cache.put(url, response);
  await cache.put("/", shell);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const shell = await fetch("/", { cache: "reload" });
      await cacheShell(shell);
      // Existing tabs keep their current worker until closed; avoid mixed-version shells.
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter(
            (key) =>
              (key === "sakshi-v1" || key.startsWith("sakshi-shell-")) &&
              key !== CACHE,
          )
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/")
  )
    return;

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response.ok) {
            // Only cache navigations whose full referenced asset set is available.
            const shell = response.clone();
            event.waitUntil(
              (async () => {
                try {
                  await cacheShell(shell);
                } catch {
                  /* preserve the last complete offline shell */
                }
              })(),
            );
            return response;
          }
        } catch {}
        return (await caches.open(CACHE))
          .match("/")
          .then((response) => response ?? Response.error());
      })(),
    );
  } else if (
    url.pathname.startsWith("/assets/") ||
    ["/manifest.webmanifest", "/icon.svg", "/welcome-worker.jpg"].includes(url.pathname)
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (validAsset(url.pathname, response))
          await cache.put(request, response.clone());
        return response;
      })(),
    );
  }
});
