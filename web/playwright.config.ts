// Browser tests (OPFS, Workers, wasm pthreads). Vite serves the pages so the
// COOP/COEP headers from vite.config.ts apply (SharedArrayBuffer needs them).
// WebKit here is Playwright's Windows build: the nearest stand-in for iOS Safari.
import { defineConfig, devices } from "@playwright/test";

const PORT = 5179;
const PAGES_PORT = 5180; // GitHub-Pages-like server without COOP/COEP (test/pages-server.mjs)

export default defineConfig({
  testDir: "test",
  testMatch: "**/*.browser.test.ts",
  // Tests in one file share nothing, but the engine is heavy: one browser at a time.
  workers: 1,
  timeout: 120_000,
  reporter: "list",
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [
    { name: "chromium", testIgnore: "**/pages.*", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", testIgnore: "**/pages.*", use: { ...devices["Desktop Safari"] } },
    // Chromium only: Windows WebKit lacks OPFS sync handles (see storage.browser.test.ts).
    {
      name: "pages-chromium",
      testMatch: "**/pages.browser.test.ts",
      use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${PAGES_PORT}` },
    },
  ],
  webServer: [
    {
      command: `npx vite --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}/spike.html`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `node test/pages-server.mjs ${PAGES_PORT}`,
      url: `http://localhost:${PAGES_PORT}/anki-pocket/spike.html`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
