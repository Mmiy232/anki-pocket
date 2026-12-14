// Serves GitHub-Pages-like copies of the site for test/pages.browser.test.ts and
// test/offline.browser.test.ts: built with BASE=/anki-pocket/ and served under that
// sub-path with NO COOP/COEP headers (like Pages), so only the service worker can make
// the page cross-origin isolated. Like Pages it sends `Access-Control-Allow-Origin: *`
// and no CORP, and gzips what it sends (`Content-Encoding: gzip`, the compressed
// Content-Length) when the browser accepts it.
//
// It holds three builds and serves one at a time (offline.browser.test.ts switches):
//   a       this build, as `npm run build` makes it (vite build, engine, precache manifest)
//   b       a copy of a with one change (<meta name="pocket-build" content="b"> in
//           index.html), its precache manifest written again: a new version
//   legacy  the site at LEGACY_COMMIT, what is live on GitHub Pages and on the user's iPhone:
//           index.html only refreshes to spike.html (the Home Screen icon opens spike.html),
//           which coi-sw.js isolates; with that commit's own engine (built once, kept while
//           the commit is the same)
// Control (outside the site's path):
//   GET /__pages/serve/<a|b|legacy>   serve that build from now on (a at start)
//   GET /__pages/network/<on|off>     off: drop every connection to the site, like no network
//   GET /__pages/stale/<off|plain|always>
//                                     a stale CDN edge: while serving b, index.html comes
//                                     from a, always or only for the URL without a query
//                                     (`?v=<build>` then gets b's own bytes)
// usage: node test/pages-server.mjs <port>
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const repo = join(root, "..");
const base = "/anki-pocket/";
const port = Number(process.argv[2] ?? 5180);
/** The live site (Phase 1, origin/main): the engine spike, isolated by coi-sw.js alone (no sw.js, no cache). */
const LEGACY_COMMIT = "8bd155552cc9427059bb4b4a097299c099fa55d2";

const builds = {
  a: join(root, "dist-pages"),
  b: join(root, "dist-pages-b"),
  legacy: join(root, "dist-pages-legacy"),
};
const env = { ...process.env, BASE: base };
const vite = join(root, "node_modules", "vite", "bin", "vite.js");

/** Copies a folder (cpSync crashed node on this machine, see scripts/stage-engine.mjs). */
function copyDir(from, to) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const source = join(from, name);
    if (statSync(source).isDirectory()) {
      copyDir(source, join(to, name));
    } else {
      copyFileSync(source, join(to, name));
    }
  }
}

/** Engine binaries come from the committed engine-dist/, as in CI. */
function stageEngine(out) {
  execFileSync(process.execPath, ["scripts/stage-engine.mjs", "stage", out], { cwd: root, stdio: "inherit" });
}

// a: this build.
execFileSync(process.execPath, [vite, "build", "--outDir", builds.a, "--emptyOutDir"], { cwd: root, stdio: "inherit", env });
stageEngine(builds.a);
// b: the same site with one change, so a new version of the service worker.
rmSync(builds.b, { recursive: true, force: true });
copyDir(builds.a, builds.b);
const indexB = join(builds.b, "index.html");
writeFileSync(indexB, readFileSync(indexB, "utf8").replace("<head>", '<head>\n    <meta name="pocket-build" content="b" />'));
for (const out of [builds.a, builds.b]) {
  execFileSync(process.execPath, ["scripts/precache-manifest.mjs", out], { cwd: root, stdio: "inherit" });
}
// legacy: the app at LEGACY_COMMIT, built from its sources (taken out of git) with this
// folder's node_modules.
const stamp = join(builds.legacy, ".commit");
if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== LEGACY_COMMIT) {
  const src = join(root, "dist-pages-legacy-src");
  rmSync(src, { recursive: true, force: true });
  const paths = ["web/index.html", "web/spike.html", "web/src", "web/public", "web/vite.config.ts", "web/svelte.config.js", "web/package.json"];
  const listed = execFileSync("git", ["ls-tree", "-r", "-z", "--name-only", LEGACY_COMMIT, "--", ...paths], { cwd: repo });
  if (!listed.length) {
    throw new Error(`no sources of ${LEGACY_COMMIT} found`);
  }
  for (const path of listed.toString("utf8").split("\0").filter(Boolean)) {
    const file = join(src, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, execFileSync("git", ["show", `${LEGACY_COMMIT}:${path}`], { cwd: repo, maxBuffer: 64 << 20 }));
  }
  execFileSync(process.execPath, [vite, "build", "--outDir", builds.legacy, "--emptyOutDir"], {
    cwd: join(src, "web"),
    stdio: "inherit",
    env,
  });
  // Its own engine (the one live then), from its engine-dist/.
  const engine = join(builds.legacy, "engine");
  mkdirSync(engine, { recursive: true });
  const engineFiles = execFileSync("git", ["ls-tree", "-z", "--name-only", `${LEGACY_COMMIT}:web/engine-dist`], { cwd: repo });
  for (const name of engineFiles.toString("utf8").split("\0").filter(Boolean)) {
    writeFileSync(join(engine, name), execFileSync("git", ["show", `${LEGACY_COMMIT}:web/engine-dist/${name}`], { cwd: repo, maxBuffer: 256 << 20 }));
  }
  writeFileSync(stamp, LEGACY_COMMIT);
}

let serving = "a";
let networkOn = true;
/** off | plain | always (see the header). */
let stale = "off";

const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".wasm": "application/wasm",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".woff": "font/woff",
  ".md": "text/markdown",
};
/** Gzipped files (by path and modification time): each is compressed once. */
const gzipped = new Map();
function gzipOf(file) {
  const key = `${file}:${statSync(file).mtimeMs}`;
  let body = gzipped.get(key);
  if (!body) {
    body = gzipSync(readFileSync(file));
    gzipped.set(key, body);
  }
  return body;
}
/** Already compressed: sent as they are. */
const COMPRESSED = new Set([".png", ".woff", ".woff2"]);

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const control = /^\/__pages\/(serve|network|stale)\/([a-z]+)$/.exec(url.pathname);
  if (control) {
    const [, what, value] = control;
    if (what === "serve" && value in builds) {
      serving = value;
    } else if (what === "network" && (value === "on" || value === "off")) {
      networkOn = value === "on";
    } else if (what === "stale" && ["off", "plain", "always"].includes(value)) {
      stale = value;
    } else {
      res.writeHead(400).end("unknown");
      return;
    }
    res.writeHead(200, { "content-type": "text/plain" }).end(`${what} ${value}`);
    return;
  }
  if (!networkOn) {
    req.socket.destroy();
    return;
  }
  if (!url.pathname.startsWith(base)) {
    res.writeHead(404).end("not under " + base);
    return;
  }
  const path = decodeURIComponent(url.pathname.slice(base.length));
  const staleEdge =
    serving === "b" && (path === "" || path === "index.html") && (stale === "always" || (stale === "plain" && !url.search));
  const out = staleEdge ? builds.a : builds[serving];
  let file = normalize(join(out, path));
  if (file !== out && !file.startsWith(out + sep)) {
    res.writeHead(403).end();
    return;
  }
  if (existsSync(file) && statSync(file).isDirectory()) {
    file = join(file, "index.html");
  }
  if (!existsSync(file) || file.endsWith(".commit")) {
    res.writeHead(404).end("not found");
    return;
  }
  // Deliberately no COOP/COEP; GitHub Pages allows CORS on every file.
  const headers = {
    "content-type": types[extname(file)] ?? "application/octet-stream",
    "access-control-allow-origin": "*",
  };
  if (/\bgzip\b/.test(req.headers["accept-encoding"] ?? "") && !COMPRESSED.has(extname(file))) {
    const body = gzipOf(file);
    res.writeHead(200, { ...headers, "content-encoding": "gzip", "content-length": body.length, vary: "Accept-Encoding" });
    res.end(body);
    return;
  }
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
}).listen(port, 'localhost', () => console.log(`pages server on http://localhost:${port}${base}`));
