// Node tests for scripts/precache-manifest.mjs: after `vite build` it writes into
// dist/sw.js every built file with the sha256 of its bytes (what the service worker
// precaches, and checks it got) and a hash of all of them (its cache name), so any
// change to any file is a new version.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../scripts/precache-manifest.mjs", import.meta.url));
/** sw.js as the build leaves it (minified, placeholders still in). */
const BUILT_SW = 'const e="anki-pocket-__POCKET_BUILD__",t=[`__POCKET_FILES__`];self.x=[e,t];\n';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function build(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "precache-"));
  dirs.push(dir);
  for (const [path, text] of Object.entries({ "sw.js": BUILT_SW, ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

function run(dir: string): void {
  execFileSync(process.execPath, [SCRIPT, dir], { stdio: "pipe" });
}

/** The build hash and the files (with their sha256) written into `dir`/sw.js. */
function manifest(dir: string): { build: string; files: string[]; hashes: Record<string, string> } {
  const sw = readFileSync(join(dir, "sw.js"), "utf8");
  const build = /anki-pocket-([0-9a-f]+)"/.exec(sw)?.[1] ?? "";
  const entries = JSON.parse(/t=(\[\[.*?\]\])/.exec(sw)?.[1] ?? "null") as [string, string][];
  return { build, files: entries.map(([file]) => file), hashes: Object.fromEntries(entries) };
}

const SITE = {
  "index.html": "<!doctype html>",
  "spike.html": "<!doctype html>",
  "assets/index-abc.js": "app",
  "anki/reviewer.css": "body{}",
  "anki/js/vendor/mathjax/output/chtml/fonts/woff-v2/MathJax_Zero.woff": "font",
  "engine/anki_wasm.wasm": "wasm",
  "coi-sw.js": "legacy",
};

describe("precache-manifest", () => {
  it("lists every file of the build but the service workers, sorted", () => {
    const dir = build(SITE);
    run(dir);
    const { build: hash, files } = manifest(dir);
    expect(files).toEqual([
      "anki/js/vendor/mathjax/output/chtml/fonts/woff-v2/MathJax_Zero.woff",
      "anki/reviewer.css",
      "assets/index-abc.js",
      "engine/anki_wasm.wasm",
      "index.html",
      "spike.html",
    ]);
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    // Each file with the sha256 of its bytes: the worker stores only what matches.
    const { hashes } = manifest(dir);
    for (const file of files) {
      expect(hashes[file], file).toBe(createHash("sha256").update(readFileSync(join(dir, file))).digest("hex"));
    }
    expect(readFileSync(join(dir, "sw.js"), "utf8")).not.toContain("__POCKET_");
  });

  it("hashes every file and the worker's code: the same build gives the same hash, any change a new one", () => {
    const first = build(SITE);
    const same = build(SITE);
    const changed = build({ ...SITE, "anki/reviewer.css": "body{margin:0}" });
    const newWorker = build({ ...SITE, "sw.js": `self.y=1;${BUILT_SW}` });
    for (const dir of [first, same, changed, newWorker]) {
      run(dir);
    }
    expect(manifest(same).build).toBe(manifest(first).build);
    expect(manifest(changed).build).not.toBe(manifest(first).build);
    expect(manifest(newWorker).build).not.toBe(manifest(first).build);
  });

  it("fails on a sw.js without its placeholders (already written, or not built)", () => {
    const dir = build(SITE);
    run(dir);
    expect(() => run(dir)).toThrow();
  });

  it("fails on a sw.js that imports a module (a classic service worker cannot)", () => {
    const dir = build({ ...SITE, "sw.js": `import{a}from"./assets/x.js";${BUILT_SW}` });
    expect(() => run(dir)).toThrow();
  });
});
