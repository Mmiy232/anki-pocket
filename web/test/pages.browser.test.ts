// GitHub Pages simulation: the site is built with BASE=/anki-pocket/ and served
// WITHOUT COOP/COEP headers (test/pages-server.mjs). Only the service worker (sw.js)
// can isolate the page. Offline use and updates: offline.browser.test.ts.
// The app is the index (/anki-pocket/); the engine spike stays at spike.html?debug (plain
// spike.html sends the live site's Home Screen icon on to the app).
// Run: npx playwright test pages
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const SMALL = fileURLToPath(new URL("../../testdata/small.apkg", import.meta.url));
const FEATURES = fileURLToPath(new URL("../../testdata/features.apkg", import.meta.url));

test("sub-path site becomes cross-origin isolated, imports a deck and answers a card", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // The server really sends no isolation headers: this is the Pages situation.
  const raw = await page.request.get("/anki-pocket/spike.html");
  expect(raw.headers()["cross-origin-opener-policy"]).toBeUndefined();

  await page.goto("/anki-pocket/spike.html?debug"); // first visit: registers the SW and reloads once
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

test("the card frame gets Anki's files from the app on the sub-path, and fetches nothing itself", async ({ page }) => {
  // The card frame has an opaque origin, so the service worker does not control it
  // (offline its own requests would fail): the app reads Anki's files through the
  // service worker and puts them in the frame's page or hands them over as Blobs.
  // Its MathJax must still render.
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const blocked: string[] = [];
  page.on("requestfailed", (r) => blocked.push(`${r.url()} ${r.failure()?.errorText}`));
  const fromFrame: string[] = [];
  page.on("request", (r) => {
    if (r.frame() !== page.mainFrame() && /^https?:/.test(r.url())) {
      fromFrame.push(r.url());
    }
  });
  await page.goto("/anki-pocket/");
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible({ timeout: 60_000 });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import", exact: true }).first().click();
  await (await chooser).setFiles(FEATURES);
  const sheet = page.getByRole("dialog", { name: "Import" });
  await expect(sheet.getByText("4 notes added, 0 updated")).toBeVisible({ timeout: 60_000 });
  await sheet.getByRole("button", { name: "Done" }).click();
  await page.locator('[data-deck="Pocket Features"] .deck-button').click();

  const card = page.frameLocator("[data-testid=card-frame]");
  await expect(card.locator("#qa")).toContainText("ما هي الرئة؟");
  await expect(page.locator("[data-testid=card-frame][data-ready]")).toBeAttached();
  // Anki's reviewer.css (body margin 20px) and webview.css (its colour variables).
  expect(await card.locator("body").evaluate((el) => getComputedStyle(el).marginTop)).toBe("20px");
  expect(await card.locator("body").evaluate((el) => getComputedStyle(el).getPropertyValue("--canvas").trim())).not.toBe("");
  await page.getByRole("button", { name: "Show Answer" }).click();
  await page.locator('[data-answer="Easy"]').click();
  await expect(card.locator("mjx-container")).toHaveCount(1);
  expect(blocked).toEqual([]);
  expect(fromFrame).toEqual([]);
  expect(errors).toEqual([]);
});
