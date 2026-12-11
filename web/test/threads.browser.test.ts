// Browser tests: engine calls that start threads inside rslib (rayon's global pool,
// FSRS's progress thread, zstd's compression workers) must return, not hang.
// Emscripten runs each thread on a Worker from a fixed pool; a thread started when the
// pool is empty needs a new Worker, and that cannot start while the engine Worker is
// blocked in the call that waits for the thread. Before the fixed-size pools
// (engine/src/main.rs, patch 0003, PTHREAD_POOL_SIZE) computeFsrsParams after
// getRetentionWorkload hung here. Run: npx playwright test threads
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const SMALL = fileURLToPath(new URL("../../testdata/small.apkg", import.meta.url));
const CALL_TIMEOUT_MS = 60_000;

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

/** `body` in the page, or a "timed out" failure after CALL_TIMEOUT_MS (a hung engine never answers). */
async function within<T>(what: string, run: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${CALL_TIMEOUT_MS} ms (engine hung?)`)), CALL_TIMEOUT_MS);
  });
  try {
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function loadWithDeck(page: Page): Promise<void> {
  await page.goto("/spike.html");
  await page.waitForFunction(() => window.spike !== undefined);
  await page.evaluate(() => window.spike.openCollection());
  await page.setInputFiles("#apkg", SMALL);
  const run = await page.evaluate(() => window.spike.importPicked());
  expect(run.result?.notesAdded).toBe(20);
  // Review history over past days, so FSRS has items to train on: each Default-deck
  // card is answered twice, days apart (answering moves no clock; only the revlog time).
  await page.evaluate(async () => {
    for (let i = 0; i < 10; i++) {
      await window.spike.addBasicNote(`fsrs ${i}`, "x");
    }
    const day = 86_400_000;
    for (let i = 0; i < 20; i++) {
      await window.spike.answerFirstGood(Date.now() - (30 - i) * day);
    }
  });
}

test("FSRS workload, FSRS optimisation and export return", async ({ page }) => {
  test.setTimeout(5 * 60_000);
  await loadWithDeck(page);
  const cores = await page.evaluate(() => navigator.hardwareConcurrency);

  const retentions = await within("getRetentionWorkload", page.evaluate(() => window.spike.retentionWorkload()));
  expect(retentions).toBe(30); // desired retention 70..99 %
  // Again: the second call reuses the threads of the first.
  expect(await within("getRetentionWorkload (2nd)", page.evaluate(() => window.spike.retentionWorkload()))).toBe(30);

  const fsrs = await within("computeFsrsParams", page.evaluate(() => window.spike.computeFsrsParams()));
  expect(fsrs.fsrsItems).toBeGreaterThan(0); // so the optimiser (and its progress thread) really ran
  expect(fsrs.params).toBeGreaterThan(0);
  // Its progress thread went back to the pool: more optimisations still get one.
  for (let i = 2; i <= 4; i++) {
    expect((await within(`computeFsrsParams (${i})`, page.evaluate(() => window.spike.computeFsrsParams()))).fsrsItems).toBe(
      fsrs.fsrsItems,
    );
  }

  const packageBytes = await within("exportCollectionPackage", page.evaluate(() => window.spike.exportCollection()));
  expect(packageBytes).toBeGreaterThan(0);
  // The collection works after the export (which closes and reopens it).
  expect(await page.evaluate(() => window.spike.noteCount())).toBe(30);
  console.log(JSON.stringify({ hardwareConcurrency: cores, fsrsItems: fsrs.fsrsItems, packageBytes }));
});

test("export of a collection over 10 MiB returns (zstd multithread threshold)", async ({ page }) => {
  test.setTimeout(10 * 60_000);
  await page.goto("/spike.html");
  await page.waitForFunction(() => window.spike !== undefined);
  await page.evaluate(async () => {
    await window.spike.openCollection();
    await window.spike.seed(14 * 1024 * 1024);
    // Checkpoint the WAL, so collection.anki2 itself is over the threshold.
    await window.spike.closeCollection();
    await window.spike.openCollection();
  });
  const files = await page.evaluate(() => window.spike.opfsFiles());
  const dbBytes = (files["collection.anki2"] as { size: number }).size;
  expect(dbBytes).toBeGreaterThan(10 * 1024 * 1024);
  const packageBytes = await within("exportCollectionPackage", page.evaluate(() => window.spike.exportCollection(false)));
  expect(packageBytes).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.spike.searchCount('"seed 0"'))).toBe(1);
  console.log(JSON.stringify({ dbBytes, packageBytes }));
});
