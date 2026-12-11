// Browser tests (OPFS, Workers, wasm pthreads). Vite serves the pages so the
// COOP/COEP headers from vite.config.ts apply (SharedArrayBuffer needs them).
// WebKit here is Playwright's Windows build: the nearest stand-in for iOS Safari.
import { defineConfig, devices } from "@playwright/test";

const PORT = 5179;

export default defineConfig({
  testDir: "test",
  testMatch: "**/*.browser.test.ts",
  // Tests in one file share nothing, but the engine is heavy: one browser at a time.
  workers: 1,
  timeout: 120_000,
  reporter: "list",
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/spike.html`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
