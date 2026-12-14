import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "test",
  testMatch: "**/*.browser.test.ts",
  workers: 1,
  timeout: 90000,
  use: {
    channel: "chrome",
    baseURL: process.env.TEST_URL || "http://localhost:5198",
    viewport: { width: 430, height: 932 },
  },
});
