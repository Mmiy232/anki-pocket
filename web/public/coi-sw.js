// Cross-origin isolation for hosts that cannot send headers (GitHub Pages).
// Re-serves every same-origin response with COOP/COEP/CORP so SharedArrayBuffer
// (wasm pthreads) works. Registered by src/coi.ts; relative paths only, so it
// works under any sub-path (https://user.github.io/anki-pocket/).
// License: GNU AGPL, version 3 or later.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const request = event.request;
  // Chrome bug: only-if-cached is only valid for same-origin requests.
  if (request.cache === "only-if-cached" && request.mode !== "same-origin") {
    return;
  }
  // Let cross-origin requests pass untouched (we cannot add headers to them).
  if (new URL(request.url).origin !== self.location.origin) {
    return;
  }
  event.respondWith(
    fetch(request).then((response) => {
      if (response.status === 0) {
        return response; // opaque
      }
      const headers = new Headers(response.headers);
      headers.set("Cross-Origin-Opener-Policy", "same-origin");
      headers.set("Cross-Origin-Embedder-Policy", "require-corp");
      headers.set("Cross-Origin-Resource-Policy", "same-origin");
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }),
  );
});
