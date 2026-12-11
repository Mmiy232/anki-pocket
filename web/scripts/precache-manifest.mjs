// Writes the precache manifest into the built service worker (after `vite build` and
// `stage-engine.mjs stage`, which puts the engine in): every file of the build,
// relative to sw.js, with the sha256 (hex) of its bytes, which the worker checks before
// it stores the file (a CDN edge may still serve the build before); and a hash of all
// of them and of the worker's own code: the
// version of the service worker and its cache's name (src/sw.ts). Any change to any
// file (the page, a hashed asset, Anki's files, the engine, the worker) makes a new
// sw.js, so the browser installs it.
// Left out: sw.js itself and coi-sw.js (the legacy worker), which are never cached.
//   node scripts/precache-manifest.mjs [dist]
// License: GNU AGPL, version 3 or later.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const dist = resolve(process.argv[2] ?? fileURLToPath(new URL("../dist", import.meta.url)));
const swPath = join(dist, "sw.js");
const WORKERS = new Set(["sw.js", "coi-sw.js"]);

/** Every file under `dir`, as paths relative to `dist` with "/". */
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [relative(dist, path).split(sep).join("/")];
  });
}

const files = walk(dist)
  .filter((file) => !WORKERS.has(file))
  .sort();
let sw = readFileSync(swPath, "utf8");
// The worker's own code counts too: a change to it alone is a new version as well.
const hash = createHash("sha256").update(sw).update("\0");
const entries = files.map((file) => {
  const sha = createHash("sha256").update(readFileSync(join(dist, file))).digest("hex");
  hash.update(`${file}\0${sha}\0`);
  return [file, sha];
});
const build = hash.digest("hex").slice(0, 16);

if (/^\s*(import|export)\b|\bimport\s*\(|\bfrom\s*["']/m.test(sw)) {
  console.error(`${swPath} imports or exports a module: a classic service worker cannot`);
  process.exit(1);
}
const BUILD = /__POCKET_BUILD__/g;
const FILES = /\[\s*(["'`])__POCKET_FILES__\1\s*\]/g;
if (!sw.match(BUILD) || !sw.match(FILES)) {
  console.error(`${swPath} has no __POCKET_BUILD__ / ["__POCKET_FILES__"] placeholders (written already?)`);
  process.exit(1);
}
sw = sw.replace(BUILD, build).replace(FILES, () => JSON.stringify(entries));
writeFileSync(swPath, sw);
console.log(`precache manifest: ${files.length} files, build ${build}`);
