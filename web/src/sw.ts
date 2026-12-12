// The service worker (built to sw.js at the site's base path, /anki-pocket/ on Pages).
// It makes the app work offline and keeps it cross-origin isolated on a host that cannot
// send headers (GitHub Pages):
// - install: precaches every file of the build into the cache "anki-pocket-<build
//   hash>" (scripts/precache-manifest.mjs writes the files, the sha256 of each and the
//   build hash in below). Each file is checked against its sha256 before anything is
//   stored: GitHub Pages sits behind a CDN that may still serve files of the build
//   before for a few minutes after a deploy (`cache: "reload"` only skips the browser's
//   HTTP cache), and a mixed build cached under this build's name would never be
//   replaced. A file that does not match is fetched once more with `?v=<build hash>`
//   (a URL no edge has cached) and stored under its plain URL; if it still does not
//   match, the install fails: the old worker and its cache stay, and the browser tries
//   again at a later launch. Only when every file matches is anything stored;
// - activate: deletes this app's caches of other builds (only "anki-pocket-*": other
//   projects on the same origin, user.github.io/other, keep theirs);
// - fetch, same-origin GET: cache first (a navigation gets the cached page, else
//   index.html), else the network. Nothing fetched is cached: only the build is. A
//   build file missing from the cache (the browser evicted it) starts one background
//   precache, verified as above, per life of the worker, so offline use comes back by
//   itself. Every response gets COOP same-origin, COEP require-corp and CORP
//   same-origin, so the page is isolated (SharedArrayBuffer, the engine's threads)
//   offline too; its other headers stay (Pages' `Access-Control-Allow-Origin: *`);
// - a new version waits until the app asks it to take over (SKIP_WAITING, after the
//   user taps the update banner: src/app/update.svelte.ts), except when it replaces the
//   legacy coi-sw.js: then it takes over at once, without a reload (the page already
//   runs this build);
// - OFFLINE_STATUS (from Settings: src/app/offline.ts): answers on the message's port
//   whether its cache holds every file of its build ({ complete }).
// The legacy coi-sw.js (public/coi-sw.js) is the worker before this one, live on phones
// at the same scope. It only re-served same-origin responses from the network with the
// isolation headers and cached nothing. It stays at its URL byte for byte as published,
// so phones it controls never reinstall it; nothing registers it any more. The app
// (src/coi.ts) registers sw.js on every launch, which replaces it in its registration;
// until sw.js has precached and taken over, coi-sw.js keeps the page isolated.
// A classic script with no imports (precache-manifest.mjs checks).
// License: GNU AGPL, version 3 or later.

const sw = self as unknown as ServiceWorkerGlobalScope;

/** Written in by scripts/precache-manifest.mjs after the build. */
const BUILD: string = "__POCKET_BUILD__";
/** The build's files, relative to this script (its folder is the app's base path), with the sha256 (hex) of each. */
const FILES = ["__POCKET_FILES__"] as unknown as [file: string, sha256: string][];

const PREFIX = "anki-pocket-";
const CACHE = PREFIX + BUILD;
/** The app's page, for navigations that have none of their own (start_url "./"). */
const INDEX = new URL("index.html", sw.location.href).href;
/** The absolute URL of each build file. */
const BUILD_URLS = new Set(FILES.map(([file]) => new URL(file, sw.location.href).href));
const LEGACY = /\/coi-sw\.js$/;

const ISOLATION: Record<string, string> = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};

/** The sha256 of `bytes`, in hex. */
async function sha256(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * `file` as this build has it: fetched past the HTTP cache, then once more past any CDN
 * edge (`?v=<build>`) if its bytes are not the build's. Throws if neither is.
 */
async function fetchVerified(file: string, expected: string): Promise<[url: string, response: Response]> {
  const url = new URL(file, sw.location.href).href;
  for (const attempt of [url, `${url}?v=${BUILD}`]) {
    const response = await fetch(attempt, { cache: "reload" });
    if (!response.ok) {
      continue;
    }
    const bytes = await response.arrayBuffer();
    if ((await sha256(bytes)) === expected) {
      const { status, statusText } = response;
      return [url, new Response(bytes, { status, statusText, headers: decodedHeaders(response.headers) })];
    }
  }
  throw new Error(`${file}: the server did not send build ${BUILD}'s bytes`);
}

/** Fetches and checks every file of the build, then stores them all (nothing on a failure). */
async function precache(): Promise<void> {
  const files = await Promise.all(FILES.map(([file, expected]) => fetchVerified(file, expected)));
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(([url, response]) => cache.put(url, response)));
}

/** The background precache after a build file was missing from the cache (once per worker life). */
let refilling: Promise<void> | undefined;

sw.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      await precache();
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
  const type = (event.data as { type?: unknown } | null)?.type;
  if (type === "SKIP_WAITING") {
    void sw.skipWaiting();
  } else if (type === "OFFLINE_STATUS") {
    event.waitUntil(cacheComplete().then((complete) => event.ports[0]?.postMessage({ complete })));
  }
});

/** This build's cache holds every file of the build. */
async function cacheComplete(): Promise<boolean> {
  if (!(await caches.has(CACHE))) {
    return false;
  }
  const cached = new Set((await (await caches.open(CACHE)).keys()).map((request) => request.url));
  return [...BUILD_URLS].every((url) => cached.has(url));
}

sw.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== sw.location.origin) {
    return; // never cross-origin: the browser fetches it as usual
  }
  // Chrome bug: only-if-cached is only valid for same-origin requests.
  if (request.cache === "only-if-cached" && request.mode !== "same-origin") {
    return;
  }
  event.respondWith(respond(event, request));
});

async function respond(event: FetchEvent, request: Request): Promise<Response> {
  const cache = await caches.open(CACHE);
  const navigate = request.mode === "navigate";
  const cached = navigate
    ? ((await cache.match(request, { ignoreSearch: true, ignoreVary: true })) ?? (await cache.match(INDEX)))
    : await cache.match(request, { ignoreVary: true });
  if (!cached && (navigate || BUILD_URLS.has(request.url)) && !refilling) {
    // The cache lost (some of) the build: precache it again, in the background.
    refilling = precache().catch((e: unknown) => console.warn("precaching the build again failed:", e));
    event.waitUntil(refilling);
  }
  return isolated(cached ?? (await fetch(request)));
}

/**
 * `headers` for a Response rebuilt from the decoded bytes of one: the server's
 * Content-Encoding (Pages gzips) and its compressed Content-Length no longer apply.
 */
function decodedHeaders(headers: Headers): Headers {
  const decoded = new Headers(headers);
  decoded.delete("content-encoding");
  decoded.delete("content-length");
  return decoded;
}

/** `response` with the isolation headers added (its own kept, but for the encoding: see decodedHeaders). */
function isolated(response: Response): Response {
  if (response.status === 0) {
    return response; // opaque: its headers cannot be changed
  }
  const headers = decodedHeaders(response.headers);
  for (const [name, value] of Object.entries(ISOLATION)) {
    headers.set(name, value);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
