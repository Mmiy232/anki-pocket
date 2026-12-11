/// <reference types="vitest/config" />
import { defineConfig } from "vite";

// The engine uses SharedArrayBuffer (wasm pthreads), which needs cross-origin isolation.
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: "es" },
  // Vitest runs the Node tests only; *.browser.test.ts are Playwright's (playwright.config.ts).
  test: { include: ["test/**/*.node.test.ts"] },
});
