// Serves a GitHub-Pages-like copy of the site for test/pages.browser.test.ts:
// built with BASE=/anki-pocket/ and served under that sub-path with NO COOP/COEP headers
// (like Pages), so only coi-sw.js can make the page cross-origin isolated. Like Pages it
// sends `Access-Control-Allow-Origin: *` and no CORP: the card frame (an opaque origin,
// which the service worker does not control) loads Anki's files by CORS.
// usage: node test/pages-server.mjs <port>
import { execSync } from "node:child_process";
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = "dist-pages";
const base = "/anki-pocket/";
const port = Number(process.argv[2] ?? 5180);

execSync(`npx vite build --outDir ${out} --emptyOutDir`, { cwd: root, stdio: "inherit", env: { ...process.env, BASE: base } });
// Engine binaries come from the committed engine-dist/, as in CI.
mkdirSync(join(root, out, "engine"), { recursive: true });
for (const name of readdirSync(join(root, "engine-dist"))) {
  copyFileSync(join(root, "engine-dist", name), join(root, out, "engine", name));
}

const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".woff": "font/woff",
};
createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (!url.pathname.startsWith(base)) {
    res.writeHead(404).end("not under " + base);
    return;
  }
  let file = normalize(join(root, out, decodeURIComponent(url.pathname.slice(base.length))));
  if (!file.startsWith(join(root, out))) {
    res.writeHead(403).end();
    return;
  }
  if (existsSync(file) && statSync(file).isDirectory()) {
    file = join(file, "index.html");
  }
  if (!existsSync(file)) {
    res.writeHead(404).end("not found");
    return;
  }
  // Deliberately no COOP/COEP; GitHub Pages allows CORS on every file.
  res.writeHead(200, {
    "content-type": types[extname(file)] ?? "application/octet-stream",
    "access-control-allow-origin": "*",
  });
  createReadStream(file).pipe(res);
}).listen(port, () => console.log(`pages server on http://localhost:${port}${base}`));
