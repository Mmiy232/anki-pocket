/// <reference types="vitest/config" />
import { readFileSync } from "node:fs";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig, type Connect, type Plugin } from "vite";

const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")) as { version: string };

// The engine uses SharedArrayBuffer (wasm pthreads), which needs cross-origin isolation.
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

/**
 * Anki's files in public/anki/ load in the card frame, a sandboxed iframe with an
 * opaque origin: for it they are cross-origin, so under COEP require-corp it fetches
 * them by CORS (src/app/card-frame.ts), which needs Access-Control-Allow-Origin. GitHub
 * Pages sends it on every file (test/pages-server.mjs does too); here only these files
 * get it. No CORP on purpose: the dev server stays as strict as Pages.
 */
const cardAssetHeaders = {
  "Access-Control-Allow-Origin": "*",
};

function cardAssets(base: string): Plugin {
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    if (req.url?.startsWith(`${base}anki/`)) {
      for (const [name, value] of Object.entries(cardAssetHeaders)) {
        res.setHeader(name, value);
      }
    }
    next();
  };
  return {
    name: "anki-pocket-card-assets",
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}

const base = process.env.BASE ?? "/";

// BASE is the sub-path of a project Pages site (/anki-pocket/); every URL goes through import.meta.env.BASE_URL.
export default defineConfig({
  base,
  plugins: [svelte(), cardAssets(base)],
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: { rollupOptions: { input: { index: "index.html", spike: "spike.html" } } },
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: "es" },
  // Vitest runs the Node tests only; *.browser.test.ts are Playwright's (playwright.config.ts).
  test: { include: ["test/**/*.node.test.ts"] },
});
