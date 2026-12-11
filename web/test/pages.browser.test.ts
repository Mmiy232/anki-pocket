// GitHub Pages simulation (Task 7): the site is built with BASE=/anki-pocket/ and served
// WITHOUT COOP/COEP headers (test/pages-server.mjs). Only coi-sw.js can isolate the page.
// The app is the index (/anki-pocket/); the engine spike stays at spike.html.
// Run: npx playwright test pages
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const SMALL = fileURLToPath(new URL("../../testdata/small.apkg", import.meta.url));

test("sub-path site becomes cross-origin isolated, imports a deck and answers a card", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // The server really sends no isolation headers: this is the Pages situation.
  const raw = await page.request.get("/anki-pocket/spike.html");
  expect(raw.headers()["cross-origin-opener-policy"]).toBeUndefined();

  await page.goto("/anki-pocket/spike.html"); // first visit: registers the SW and reloads once
  await page.waitForFunction(() => window.crossOriginIsolated === true, undefined, { timeout: 30_000 });
  await expect(page.locator("#status")).toContainText("crossOriginIsolated: true");
  // Exactly one reload happened, not a loop.
  expect(await page.evaluate(() => sessionStorage.getItem("coi-reloaded"))).toBe("1");

  // The phone buttons: import, pick the deck, next card, show answer, Good.
  await page.setInputFiles("#apkg", SMALL);
  await page.locator("#import").click();
  await expect(page.locator("#import-state")).toContainText("done:", { timeout: 60_000 });
  await expect(page.locator("#deck option")).not.toHaveCount(0);
  await page.locator("#deck").selectOption({ label: "Pocket Small" });
  await page.locator("#study").click();
  await expect(page.locator("#show-answer")).toBeEnabled();
  await page.locator("#show-answer").click();
  await expect(page.locator("#answers button")).toHaveCount(4);
  await page.locator("#answers button", { hasText: "Good" }).click();
  await expect(page.locator("#answers button")).toHaveCount(0);
  await expect(page.locator("#show-answer")).toBeEnabled(); // next card is on screen

  const counts = await page.evaluate(async () => window.spike.reviewCounts(await window.spike.deckIdByName("Pocket Small")));
  expect(counts.newCount).toBe(19);
  await expect(page.locator("#status")).toContainText("engine heap:");
  await expect(page.locator("#error")).toHaveText("");
  expect(errors).toEqual([]);
  // AGPL: the page offers its source.
  const source = page.getByRole("link", { name: "Source code (AGPL-3.0)" });
  await expect(source).toBeVisible();
  await expect(source).toHaveAttribute("href", "https://github.com/Mmiy232/anki-pocket");
});

test("the app at the sub-path index becomes isolated and opens the engine", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/anki-pocket/"); // registers the SW and reloads once
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible({ timeout: 60_000 });
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
  expect(await page.evaluate(() => sessionStorage.getItem("coi-reloaded"))).toBe("1");
  await expect(page.getByRole("tablist", { name: "Tabs" })).toBeVisible();
  // The built app has no test handles.
  expect(await page.evaluate(() => "__pocket" in window)).toBe(false);

  // Manifest and icons resolve under the sub-path.
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBe("/anki-pocket/manifest.webmanifest");
  const manifestUrl = new URL(href!, page.url()).href;
  const manifest = await (await page.request.get(manifestUrl)).json();
  expect(manifest.name).toBe("Anki Pocket");
  for (const icon of manifest.icons as { src: string }[]) {
    expect((await page.request.get(new URL(icon.src, manifestUrl).href)).ok(), icon.src).toBe(true);
  }
  expect(new URL(manifest.start_url, manifestUrl).pathname).toBe("/anki-pocket/");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", "/anki-pocket/icons/apple-touch-icon.png");

  // Settings offers the source (AGPL).
  await page.getByRole("tab", { name: "Settings" }).click();
  const source = page.getByRole("link", { name: "Source code (AGPL-3.0)" });
  await expect(source).toHaveAttribute("href", "https://github.com/Mmiy232/anki-pocket");
  expect(errors).toEqual([]);
});
