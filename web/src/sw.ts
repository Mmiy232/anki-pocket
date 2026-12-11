// The service worker (built to sw.js at the site's base path, /anki-pocket/ on Pages).
// It makes the app work offline and keeps it cross-origin isolated on a host that cannot
// send headers (GitHub Pages):
// - install: precaches every file of the build (scripts/precache-manifest.mjs writes the
//   list and the build hash in below) into the cache "anki-pocket-<build hash>";
// - activate: deletes this app's caches of other builds (only "anki-pocket-*": other
//   projects on the same origin, user.github.io/other, keep theirs);
// - fetch, same-origin GET: cache first (a navigation gets the cached page, else
//   index.html), else the network. Nothing fetched is cached: only the build is. Every
//   response gets COOP same-origin, COEP require-corp and CORP same-origin, so the page
//   is isolated (SharedArrayBuffer, the engine's threads) offline too; its other headers
//   stay (Pages' `Access-Control-Allow-Origin: *` on Anki's files);
// - a new version waits until the app asks it to take over (SKIP_WAITING, after the
//   user taps the update banner: src/app/update.svelte.ts), except when it replaces the
//   legacy coi-sw.js, which only added the headers and cached nothing: then it takes
//   over at once, without a reload (the page already runs this build).
// A classic script with no imports (precache-manifest.mjs checks).
// License: GNU AGPL, version 3 or later.

const sw = self as unknown as ServiceWorkerGlobalScope;

/** Written in by scripts/precache-manifest.mjs after the build. */
const BUILD: string = "__POCKET_BUILD__";
/** The build's files, relative to this script (its folder is the app's base path). */
const FILES: string[] = ["__POCKET_FILES__"];

const PREFIX = "anki-pocket-";
const CACHE = PREFIX + BUILD;
/** The app's page, for navigations that have none of their own (start_url "./"). */
const INDEX = new URL("index.html", sw.location.href).href;
const LEGACY = /\/coi-sw\.js$/;

const ISOLATION: Record<string, string> = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};

sw.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Straight from the server: the HTTP cache may still hold files of the build before.
      await cache.addAll(FILES.map((file) => new Request(new URL(file, sw.location.href), { cache: "reload" })));
      const active = sw.registration.active;
      if (active && LEGACY.test(new URL(active.scriptURL).pathname)) {
        await sw.skipWaiting();
      }
    })(),
  );
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(PREFIX) && name !== CACHE) {
          await caches.delete(name);
        }
      }
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener("message", (event) => {
  if ((event.data as { type?: unknown } | null)?.type === "SKIP_WAITING") {
    void sw.skipWaiting();
  }
});

sw.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== sw.location.origin) {
    return; // never cross-origin: the browser fetches it as usual
  }
  // Chrome bug: only-if-cached is only valid for same-origin requests.
  if (request.cache === "only-if-cached" && request.mode !== "same-origin") {
    return;
  }
  event.respondWith(respond(request));
});

async function respond(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE);
  const cached =
    request.mode === "navigate"
      ? ((await cache.match(request, { ignoreSearch: true, ignoreVary: true })) ?? (await cache.match(INDEX)))
      : await cache.match(request, { ignoreVary: true });
  return isolated(cached ?? (await fetch(request)));
}

/** `response` with the isolation headers added (its own kept). */
function isolated(response: Response): Response {
  if (response.status === 0) {
    return response; // opaque: its headers cannot be changed
  }
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(ISOLATION)) {
    headers.set(name, value);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
