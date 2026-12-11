// Browser tests for the engine session (Phase 2a Task 1). Run: npx playwright test session
// Pages of one browser context share OPFS and Web Locks, like tabs of one browser.
// Deck: testdata/small.apkg ("Pocket Small", 20 Basic notes), from scripts/make-test-decks.py.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import type { Spike } from "../src/spike"; // window.spike and its type come from there
export type { Spike };

const SMALL = fileURLToPath(new URL("../../testdata/small.apkg", import.meta.url));
const DECK = "Pocket Small";

// Same reason as storage.browser.test.ts: Playwright's Windows WebKit has no usable
// OPFS sync access handles (the WASMFS OPFS backend needs them; Safari has them).
test.fixme(
  ({ browserName }) => browserName === "webkit" && process.platform === "win32",
  "Windows WebKit has no usable OPFS sync access handles (see storage.browser.test.ts)",
);

test.beforeAll(() => {
  if (!existsSync(SMALL)) {
    throw new Error(`${SMALL} missing: run scripts/make-test-decks.py in WSL (see its header)`);
  }
});

async function load(page: Page): Promise<void> {
  await page.goto("/spike.html");
  await page.waitForFunction(() => window.spike !== undefined);
}

/** Imports small.apkg through the page's file input; fails the test if it does not import. */
async function importSmall(page: Page): Promise<void> {
  await page.setInputFiles("#apkg", SMALL);
  const run = await page.evaluate(() => window.spike.importPicked());
  expect(run.error).toBeUndefined();
  expect(run.result?.notesAdded).toBe(20);
}

test("reopen after kill keeps answers and opens", async ({ context }) => {
  const first = await context.newPage();
  await load(first);
  expect(await first.evaluate(() => window.spike.startSession())).toEqual({ kind: "ready" });
  await importSmall(first);
  const deckId = await first.evaluate((name) => window.spike.deckIdByName(name), DECK);
  for (let i = 0; i < 2; i++) {
    expect(await first.evaluate((id) => window.spike.reviewNext(id), deckId)).not.toBeNull();
    await first.evaluate(() => window.spike.reviewAnswer(2));
  }
  // The page goes away with the collection open (iOS killing the app): no
  // closeCollection, its engine Worker may still hold the OPFS files for a moment.
  await first.close();

  const second = await context.newPage();
  await load(second);
  const state = await second.evaluate(() => window.spike.startSession());
  const retries = await second.evaluate(() => window.spike.sessionRetries());
  console.log(JSON.stringify({ state, retries }));
  expect(state).toEqual({ kind: "ready" });
  // Both answers were kept: 2 cards studied today, 18 of the 20 still new.
  expect(await second.evaluate(() => window.spike.searchCount("rated:1"))).toBe(2);
  const deckAgain = await second.evaluate((name) => window.spike.deckIdByName(name), DECK);
  expect((await second.evaluate((id) => window.spike.reviewCounts(id), deckAgain)).newCount).toBe(18);
});

test("second tab does not open the collection", async ({ context }) => {
  const first = await context.newPage();
  await load(first);
  expect(await first.evaluate(() => window.spike.startSession())).toEqual({ kind: "ready" });
  await first.evaluate(() => window.spike.addBasicNote("first tab"));

  const second = await context.newPage();
  await load(second);
  expect(await second.evaluate(() => window.spike.startSession())).toEqual({ kind: "other-tab" });
  // No engine was started there, so nothing in that tab can touch the collection.
  const error = await second.evaluate(() => window.spike.noteCount().then(String, (e: Error) => e.message));
  expect(error).toBe("engine not open");
  // The first tab is unaffected.
  expect(await first.evaluate(() => window.spike.searchCount("first tab"))).toBe(1);

  // Once the first tab is gone (the browser frees its lock a moment later), the second
  // one can take over.
  await first.close();
  await expect
    .poll(() => second.evaluate(() => window.spike.startSession()), { timeout: 10_000 })
    .toEqual({ kind: "ready" });
  expect(await second.evaluate(() => window.spike.searchCount("first tab"))).toBe(1);
});

test("non-zip file is rejected with NotAnkiPackageError", async ({ page }) => {
  await load(page);
  expect(await page.evaluate(() => window.spike.startSession())).toEqual({ kind: "ready" });
  await importSmall(page);
  await page.setInputFiles("#apkg", {
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("These are my notes, not a deck.\n"),
  });
  const run = await page.evaluate(() => window.spike.importPicked());
  expect(run.result).toBeUndefined();
  expect(run.error).toEqual({
    name: "NotAnkiPackageError",
    message: "This file is not an Anki deck (.apkg or .colpkg).",
  });
  expect(run.phases).toEqual([]); // nothing was copied
  // The collection is unchanged and still works.
  expect(await page.evaluate(() => window.spike.noteCount())).toBe(20);
  expect(await page.evaluate(() => window.spike.opfsDir("import"))).toEqual([]);
});
