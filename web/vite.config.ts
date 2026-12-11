/// <reference types="vitest/config" />
import { readFileSync } from "node:fs";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")) as { version: string };

// The engine uses SharedArrayBuffer (wasm pthreads), which needs cross-origin isolation.
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

// BASE is the sub-path of a project Pages site (/anki-pocket/); every URL goes through import.meta.env.BASE_URL.
export default defineConfig({
  base: process.env.BASE ?? "/",
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: { rollupOptions: { input: { index: "index.html", spike: "spike.html" } } },
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: "es" },
  // Vitest runs the Node tests only; *.browser.test.ts are Playwright's (playwright.config.ts).
  test: { include: ["test/**/*.node.test.ts"] },
});
