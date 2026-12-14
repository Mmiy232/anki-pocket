// Browser tests for streaming .apkg import (Task 5). Run: npx playwright test import
// Decks come from scripts/make-test-decks.py (testdata/, git-ignored):
// small.apkg = 20 notes, 5 images; big.apkg = 20 000 notes, 3 000 images, ~1.2 GB;
// progress.apkg = "Pocket Progress", 8 notes with learning progress and deck options.
// Each test gets a fresh browser context, so OPFS starts empty.
import { createReadStream, createWriteStream, existsSync, rmSync, statSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type BrowserType, type Page, type TestInfo } from "@playwright/test";
// window.spike and its type come from src/spike.ts.
import type { ImportRun } from "../src/spike";
import type { PackageOptions } from "../src/engine/importer";

const TESTDATA = fileURLToPath(new URL("../../testdata/", import.meta.url));
const SMALL = `${TESTDATA}small.apkg`;
const BIG = `${TESTDATA}big.apkg`;
const PROGRESS = existsSync(`${TESTDATA}current/progress.apkg`) ? `${TESTDATA}current/progress.apkg` : `${TESTDATA}progress.apkg`;
const MiB = 1024 * 1024;

// Same reason as storage.browser.test.ts: Playwright's Windows WebKit has no usable
// OPFS sync access handles (the WASMFS OPFS backend needs them; Safari has them).
test.fixme(
  ({ browserName }) => browserName === "webkit" && process.platform === "win32",
  "Windows WebKit has no usable OPFS sync access handles (see storage.browser.test.ts)",
);

test.beforeAll(() => {
  for (const deck of [SMALL, BIG, PROGRESS]) {
    if (!existsSync(deck)) {
      throw new Error(`${deck} missing: run scripts/make-test-decks.py in WSL (see its header)`);
    }
  }
});

async function load(page: Page): Promise<void> {
  await page.goto("/spike.html");
  await page.waitForFunction(() => window.spike !== undefined);
  await page.evaluate(() => window.spike.openCollection());
}

/**
 * Runs `body` on a page of a persistent (on-disk) browser profile, removed afterwards.
 * The default test context is like a private window: Chromium gives it a small,
 * memory-backed storage quota, and copying big.apkg there fails with "No space
 * available". An installed web app has a normal profile, as here.
 */
async function withProfilePage(
  browserType: BrowserType,
  testInfo: TestInfo,
  body: (page: Page) => Promise<void>,
): Promise<void> {
  const dir = testInfo.outputPath("profile");
  const context = await browserType.launchPersistentContext(dir, { baseURL: testInfo.project.use.baseURL });
  try {
    await body(context.pages()[0] ?? (await context.newPage()));
  } finally {
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Picks `path` in the page's file input and imports it (with the app's options, or `options`). */
async function importFile(page: Page, path: string, options?: PackageOptions): Promise<ImportRun> {
  await page.setInputFiles("#apkg", path);
  return page.evaluate((opts) => window.spike.importPicked(opts), options);
}

/** What the "Pocket Progress" deck shows today, and how many of its cards were ever reviewed. */
async function progressState(page: Page) {
  const id = await page.evaluate(() => window.spike.deckIdByName("Pocket Progress"));
  return {
    counts: await page.evaluate((did) => window.spike.reviewCounts(did), id),
    reviewCards: await page.evaluate(() => window.spike.searchCount('deck:"Pocket Progress" is:review')),
    reviewed: await page.evaluate(() => window.spike.searchCount('deck:"Pocket Progress" prop:reps>0')),
  };
}

function expectProgress(run: ImportRun, fileBytes: number): void {
  // The copy reports bytes as they stream, ending at the file size; then the import.
  expect(run.copy.events).toBeGreaterThan(0);
  expect(run.copy.last).toEqual({ done: fileBytes, total: fileBytes });
  expect(run.import.events).toBeGreaterThan(0);
  expect(run.phases).toEqual(["copy", "import"]);
}

test("imports small deck", async ({ page }) => {
  await load(page);
  const run = await importFile(page, SMALL);
  expect(run.error).toBeUndefined();
  expect(run.result).toEqual({ notesAdded: 20, notesUpdated: 0 });
  expectProgress(run, statSync(SMALL).size);
  expect(await page.evaluate(() => window.spike.noteCount())).toBe(20);
  expect(await page.evaluate(() => window.spike.searchCount("ما هو القلب؟"))).toBe(1);
  expect(await page.evaluate(() => window.spike.opfsDir("collection.media"))).toContain("قلب.jpg");
  expect(await page.evaluate(() => window.spike.opfsDir("import"))).toEqual([]);
});

test("import button shows picked-file info, copy progress and the diag line", async ({ page }) => {
  await load(page);
  await page.setInputFiles("#apkg", SMALL);
  await page.click("#import");
  await expect(page.locator("#import-state")).toContainText("done: 20 added");
  const log = await page.locator("#log").textContent();
  const size = statSync(SMALL).size;
  expect(log).toContain(`picked: name=small.apkg`);
  expect(log).toContain(`size=${size} bytes, head=50 4b 03 04`);
  expect(log).toContain("EOCD=true");
  const line = log!.split("\n").find((l) => l.startsWith("diag: "));
  expect(line).toBeDefined();
  const diag = JSON.parse(line!.slice("diag: ".length));
  console.log(line);
  for (const layer of [diag.opfs, diag.wasmfs]) {
    expect(layer.error).toBeUndefined();
    expect(layer.size).toBe(size);
    expect(layer.head).toBe("50 4b 03 04");
    expect(layer.tailEocd).toBe(true);
  }
});

test("reimport adds no duplicates", async ({ page }) => {
  await load(page);
  const first = await importFile(page, SMALL);
  expect(first.result?.notesAdded).toBe(20);
  const second = await importFile(page, SMALL);
  expect(second.error).toBeUndefined();
  expect(second.result?.notesAdded).toBe(0);
  expect(await page.evaluate(() => window.spike.noteCount())).toBe(20);
});

test("import keeps learning progress and deck options", async ({ page }) => {
  // The user moves their own decks: what they learnt and their deck options come along.
  await load(page);
  const run = await importFile(page, PROGRESS);
  expect(run.error).toBeUndefined();
  expect(run.result).toEqual({ notesAdded: 8, notesUpdated: 0 });
  expect(await progressState(page)).toEqual({
    // 3 reviews due today; 2 new of 3, the deck's own limit ("Pocket Progress" options).
    counts: { newCount: 2, learnCount: 0, reviewCount: 3 },
    reviewCards: 5,
    reviewed: 5,
  });
});

test("re-import with progress does not restore it for notes imported without it", async ({ page }) => {
  // This pins rslib's documented import behaviour (Anki 26.11): notes already in the
  // collection keep their cards as they are; an import adds the cards of new notes only.
  // If a later Anki changes that, this test says so.
  // What an import without scheduling (the app before this fix) left behind: all new.
  await load(page);
  const before = await importFile(page, PROGRESS, { withScheduling: false, withDeckConfigs: false });
  expect(before.result).toEqual({ notesAdded: 8, notesUpdated: 0 });
  expect((await progressState(page)).counts).toEqual({ newCount: 8, learnCount: 0, reviewCount: 0 });

  // Importing the same package again, with progress: rslib adds the cards of new notes
  // only and leaves existing cards as they are, so the progress does not come back.
  const again = await importFile(page, PROGRESS);
  expect(again.error).toBeUndefined();
  expect(again.result?.notesAdded).toBe(0);
  const after = await progressState(page);
  expect(after.reviewCards).toBe(0);
  expect(after.reviewed).toBe(0);
  expect(after.counts.reviewCount).toBe(0);
});

test("re-import after studying keeps the user's progress", async ({ page }) => {
  // The user studies, then imports the same package again (a newer copy of their deck,
  // say): what they studied here stays, and no note or card is doubled.
  await load(page);
  expect((await importFile(page, PROGRESS)).result).toEqual({ notesAdded: 8, notesUpdated: 0 });
  const deckId = await page.evaluate(() => window.spike.deckIdByName("Pocket Progress"));
  const studied: { cardId: string; reps: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const shown = await page.evaluate((id) => window.spike.reviewNext(id), deckId);
    expect(shown).not.toBeNull();
    await page.evaluate(() => window.spike.reviewAnswer(3)); // Easy: due in days
    studied.push({ cardId: shown!.cardId, reps: await page.evaluate((cid) => window.spike.cardReps(cid), shown!.cardId) });
  }
  const countsAfterStudy = await page.evaluate((id) => window.spike.reviewCounts(id), deckId);
  const cardsBefore = await page.evaluate(() => window.spike.searchCount('deck:"Pocket Progress"'));

  const again = await importFile(page, PROGRESS);
  expect(again.error).toBeUndefined();
  expect(again.result?.notesAdded).toBe(0);
  expect(await page.evaluate(() => window.spike.noteCount())).toBe(8);
  expect(await page.evaluate(() => window.spike.searchCount('deck:"Pocket Progress"'))).toBe(cardsBefore);
  for (const { cardId, reps } of studied) {
    expect(await page.evaluate((cid) => window.spike.cardReps(cid), cardId)).toBe(reps);
  }
  expect(await page.evaluate((id) => window.spike.reviewCounts(id), deckId)).toEqual(countsAfterStudy);
});

test("imports big deck without exhausting memory", async ({ playwright, browserName }, testInfo) => {
  test.setTimeout(15 * 60_000);
  await withProfilePage(playwright[browserName], testInfo, async (page) => {
    await load(page);
    const heapBefore = await page.evaluate(() => window.spike.engineMemory());
    const storage = await page.evaluate(() => window.spike.storageUsage());
    const run = await importFile(page, BIG);
    // The engine's memory never shrinks, so its size after the import is its peak.
    const heapAfter = await page.evaluate(() => window.spike.engineMemory());
    const media = await page.evaluate(() => window.spike.opfsDir("collection.media"));
    console.log(
      JSON.stringify({
        fileBytes: statSync(BIG).size,
        quotaBytes: storage.quotaBytes,
        copyMs: run.copy.ms,
        importMs: run.import.ms,
        copyEvents: run.copy.events,
        heapBeforeBytes: heapBefore,
        heapAfterCopyBytes: run.heapAfterCopy,
        heapPeakBytes: heapAfter,
        mediaFiles: media.length,
      }),
    );
    expect(run.error).toBeUndefined();
    expect(run.result).toEqual({ notesAdded: 20_000, notesUpdated: 0 });
    expectProgress(run, statSync(BIG).size);
    expect(heapAfter).toBeLessThan(512 * MiB);
    expect(media.filter((name) => !name.startsWith("."))).toHaveLength(3_000);
    expect(media).toContain("قلب.jpg");
    expect(await page.evaluate(() => window.spike.opfsDir("import"))).toEqual([]);
  });
});

test("import failure leaves collection intact", async ({ page }, testInfo) => {
  test.setTimeout(10 * 60_000);
  // The first 60% of big.apkg: a zip without its central directory.
  const truncated = testInfo.outputPath("big-truncated.apkg");
  const end = Math.floor(statSync(BIG).size * 0.6);
  await pipeline(createReadStream(BIG, { end: end - 1 }), createWriteStream(truncated));

  await load(page);
  expect((await importFile(page, SMALL)).result?.notesAdded).toBe(20);
  const run = await importFile(page, truncated);
  expect(run.result).toBeUndefined();
  expect(run.error?.name).toBe("EngineError");
  console.log(JSON.stringify({ truncatedBytes: end, error: run.error }));
  expect(await page.evaluate(() => window.spike.noteCount())).toBe(20);
  expect(await page.evaluate(() => window.spike.opfsDir("import"))).toEqual([]);
});

test("two imports at once do not clobber each other", async ({ page }) => {
  await load(page);
  await page.setInputFiles("#apkg", SMALL);
  const runs = await page.evaluate(() => window.spike.importPickedConcurrently(2));
  // They run one after the other (one temp copy each, never both): the first adds
  // the 20 notes, the second finds them already there.
  expect(runs.map((r) => r.error)).toEqual([undefined, undefined]);
  expect(runs.map((r) => r.result?.notesAdded)).toEqual([20, 0]);
  expect(await page.evaluate(() => window.spike.noteCount())).toBe(20);
  expect(await page.evaluate(() => window.spike.opfsDir("import"))).toEqual([]);
});

test("opening the collection clears leftovers of a crashed import", async ({ page }) => {
  await page.goto("/spike.html");
  await page.waitForFunction(() => window.spike !== undefined);
  // What a crash mid-copy leaves: a partial package in OPFS import/ (planted from the
  // page, before any engine runs).
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("import", { create: true });
    for (const name of ["crashed.apkg", "other.apkg"]) {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(new Uint8Array(100_000));
      await w.close();
    }
  });
  expect(await page.evaluate(() => window.spike.opfsDir("import"))).toEqual(["crashed.apkg", "other.apkg"]);
  await page.evaluate(() => window.spike.openCollection());
  expect(await page.evaluate(() => window.spike.opfsDir("import"))).toEqual([]);
  // The collection works after the clean-up.
  expect((await importFile(page, SMALL)).result?.notesAdded).toBe(20);
});

test("worker file ops cannot touch the collection or its media", async ({ page }) => {
  await load(page);
  expect((await importFile(page, SMALL)).result?.notesAdded).toBe(20);
  const refused = await page.evaluate(async () => {
    const ops: [string, string][] = [
      ["$fileBegin", "/anki/collection.anki2"],
      ["$fileBegin", "/anki/collection.media/قلب.jpg"],
      ["$fileBegin", "/anki/import/../collection.anki2"],
      ["$fileStat", "/anki/collection.anki2"],
      ["$fileRemove", "/anki/collection.anki2"],
      ["$fileRemove", "/anki/collection.media.db2"],
      ["$fileRemove", "/anki/collection.media/قلب.jpg"],
      ["$dirClear", "/anki/collection.media"],
      ["$dirClear", "/anki"],
    ];
    const out: string[] = [];
    for (const [method, path] of ops) {
      out.push(`${method} ${path}: ${await window.spike.fileOp(method, path)}`);
    }
    return out;
  });
  console.log(refused.join("\n"));
  for (const line of refused) {
    expect(line).toMatch(/: only (files in )?\/anki\/import/);
  }
  // Nothing was touched: the notes and the media are all there.
  expect(await page.evaluate(() => window.spike.noteCount())).toBe(20);
  expect(await page.evaluate(() => window.spike.opfsDir("collection.media"))).toContain("قلب.jpg");
  // The import folder itself still works.
  expect(await page.evaluate(() => window.spike.fileOp("$fileBegin", "/anki/import/x.apkg"))).toBe("ok");
  expect(await page.evaluate(() => window.spike.opfsDir("import"))).toEqual(["x.apkg"]);
  expect(await page.evaluate(() => window.spike.fileOp("$fileRemove", "/anki/import/x.apkg"))).toBe("ok");
  expect(await page.evaluate(() => window.spike.fileOp("$dirClear", "/anki/import"))).toBe("ok");
  expect(await page.evaluate(() => window.spike.opfsDir("import"))).toEqual([]);
});
