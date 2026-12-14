/// <reference types="vitest/config" />
import { readdirSync, readFileSync } from "node:fs";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")) as { version: string };

// The engine uses SharedArrayBuffer (wasm pthreads), which needs cross-origin isolation.
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

const base = process.env.BASE ?? "/";

// BASE is the sub-path of a project Pages site (/anki-pocket/); every URL goes through import.meta.env.BASE_URL.
export default defineConfig({
  base,
  plugins: [svelte(), {
    name: "offline-pdf-resources",
    apply: "build",
    generateBundle() {
      const root = new URL("./node_modules/pdfjs-dist/", import.meta.url);
      for (const dir of ["standard_fonts", "iccs", "wasm"]) {
        for (const name of readdirSync(new URL(dir + "/", root))) {
          if (name.startsWith("quickjs")) continue;
          const path = dir + "/" + name;
          this.emitFile({type:"asset",fileName:"pdf-resources/"+path,source:readFileSync(new URL(path,root))});
        }
      }
    },
  }],
  optimizeDeps: { include: ['pdfjs-dist/legacy/build/pdf.mjs'] },
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: {
    rollupOptions: {
      // The service worker (src/sw.ts) is built to sw.js at the base path, so that its
      // scope is the whole site; scripts/precache-manifest.mjs then writes its file list in.
      input: { index: "index.html", spike: "spike.html", sw: "src/sw.ts" },
      output: { entryFileNames: (chunk) => (chunk.name === "sw" ? "sw.js" : "assets/[name]-[hash].js") },
    },
  },
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: "es" },
  // Vitest runs the Node tests only; *.browser.test.ts are Playwright's (playwright.config.ts).
  test: { include: ["test/**/*.node.test.ts"] },
});
