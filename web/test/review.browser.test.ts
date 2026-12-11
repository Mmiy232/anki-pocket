// Browser tests for showing and answering a card (Task 6). Run: npx playwright test review
// Deck: testdata/small.apkg ("Pocket Small", 20 Basic notes; the first is the Arabic
// `ما هو القلب؟<br><img src="قلب.jpg">`), made by scripts/make-test-decks.py.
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

/** Opens the spike page with small.apkg imported; returns the id of its deck. */
async function loadDeck(page: Page): Promise<string> {
  await page.goto("/spike.html");
  await page.waitForFunction(() => window.spike !== undefined);
  await page.evaluate(() => window.spike.openCollection());
  await page.setInputFiles("#apkg", SMALL);
  const run = await page.evaluate(() => window.spike.importPicked());
  expect(run.error).toBeUndefined();
  return page.evaluate((name) => window.spike.deckIdByName(name), DECK);
}

test("answering Good moves the card on", async ({ page }) => {
  const deckId = await loadDeck(page);
  expect(await page.evaluate((id) => window.spike.reviewCounts(id), deckId)).toEqual({
    newCount: 20,
    learnCount: 0,
    reviewCount: 0,
  });
  const shown = await page.evaluate((id) => window.spike.reviewNext(id), deckId);
  expect(shown).not.toBeNull();
  expect(await page.evaluate((cid) => window.spike.cardReps(cid), shown!.cardId)).toBe(0);

  await page.evaluate(() => window.spike.reviewAnswer(2));

  expect(await page.evaluate((cid) => window.spike.cardReps(cid), shown!.cardId)).toBe(1);
  expect((await page.evaluate((id) => window.spike.reviewCounts(id), deckId)).newCount).toBe(19);
  // The next card is another one.
  const next = await page.evaluate((id) => window.spike.reviewNext(id), deckId);
  expect(next!.cardId).not.toBe(shown!.cardId);
});

test("renders Arabic text and media", async ({ page }) => {
  const deckId = await loadDeck(page);
  const shown = await page.evaluate((id) => window.spike.reviewNext(id), deckId);
  expect(shown!.questionHtml).toContain("ما هو القلب؟");
  expect(shown!.questionHtml).toMatch(/<img[^>]* src="blob:/);
  expect(shown!.answerHtml).toContain("القلب عضلة تضخ الدم إلى الجسم كله.");

  // The page shows the question in a sandboxed iframe; its picture must really load.
  const frame = page.locator("#card");
  await expect(frame).toHaveAttribute("sandbox", "allow-same-origin");
  const image = page.frameLocator("#card").locator("img");
  await expect(image).toHaveCount(1);
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect(await page.frameLocator("#card").locator("#qa").getAttribute("dir")).toBe("auto");
  // Arabic text lays out right to left.
  expect(await page.frameLocator("#card").locator("#qa").evaluate((el) => getComputedStyle(el).direction)).toBe("rtl");

  // Moving to the next card frees the blob URLs of this one.
  const urlBefore = shown!.questionHtml.match(/src="(blob:[^"]+)"/)![1];
  await page.evaluate(() => window.spike.reviewAnswer(2));
  await page.evaluate((id) => window.spike.reviewNext(id), deckId);
  expect(await page.evaluate((url) => fetch(url).then(() => "loaded", () => "revoked"), urlBefore)).toBe("revoked");
});

test("intervals labels non-empty", async ({ page }) => {
  const deckId = await loadDeck(page);
  const shown = await page.evaluate((id) => window.spike.reviewNext(id), deckId);
  expect(shown!.intervals).toHaveLength(4);
  for (const label of shown!.intervals) {
    expect(label).not.toBe("");
  }
  // A new card: Again is a learning step of under a minute... in Anki's defaults "<1m".
  expect(shown!.intervals[0]).toBe("<1m");
  // Showing the answer gives the page's four answer buttons, with these labels.
  await page.locator("#show-answer").click();
  const buttons = page.locator("#answers button");
  await expect(buttons).toHaveCount(4);
  expect(await buttons.allInnerTexts()).toEqual(shown!.intervals.map((label) => expect.stringContaining(label)));
});

for (const concurrent of [true, false]) {
  test(`answering the same card twice counts once (${concurrent ? "at once" : "one after the other"})`, async ({ page }) => {
    const deckId = await loadDeck(page);
    const shown = await page.evaluate((id) => window.spike.reviewNext(id), deckId);
    await page.evaluate((c) => window.spike.reviewAnswerTwice(2, c), concurrent);
    expect(await page.evaluate((cid) => window.spike.cardReps(cid), shown!.cardId)).toBe(1);
    expect((await page.evaluate((id) => window.spike.reviewCounts(id), deckId)).newCount).toBe(19);
  });
}
