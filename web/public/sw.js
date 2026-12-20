const shell = "stillframe-static-v1";
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(shell)
      .then((cache) =>
        cache.addAll(["/", "/frame.svg", "/icon-192.png", "/icon-512.png"]),
      ),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    !(
      url.pathname === "/" ||
      url.pathname.startsWith("/assets/") ||
      /^\/(frame\.svg|icon-\d+\.png)$/.test(url.pathname)
    )
  )
    return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(shell);
      if (url.pathname !== "/") {
        const hit = await cache.match(request);
        if (hit) return hit;
      }
      try {
        const response = await fetch(request);
        if (response.ok && !response.redirected)
          await cache.put(request, response.clone());
        return response;
      } catch {
        return (await cache.match(request)) || Response.error();
      }
    })(),
  );
});
