// LEGACY: the service worker before sw.js (src/sw.ts), kept at its old URL for phones
// it still controls. It only re-serves every same-origin response from the network with
// COOP/COEP/CORP so SharedArrayBuffer (wasm pthreads) works; it caches nothing. Nothing
// registers it any more: the app (src/coi.ts) registers sw.js in the same scope, which
// replaces it, and sw.js takes over at once when it finds this worker active (no
// reload: the page already runs sw.js's build). Until then this keeps the page
// isolated, so the handover never loses isolation. Do not change what it does.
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
