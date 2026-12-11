// Browser tests for the collection on OPFS (Task 4). Run: npx playwright test storage
// Each test gets a fresh browser context, so OPFS starts empty; a reload keeps it.
import { expect, test, type Page } from "@playwright/test";
import type { OpfsFile } from "../src/spike";

// Playwright's WebKit build for Windows lacks the OPFS features the WASMFS OPFS
// backend needs; Safari on iOS/macOS has them (sync access handles since Safari 15.2).
// Evidence (Playwright 1.66, WebKit 27.2 "webkit-2405", Windows 11):
// - default (ephemeral) context: `getFileHandle("probe", {create: true})` on the OPFS
//   root fails, page and Worker alike: "UnknownError: The operation failed for an
//   unknown transient reason (e.g. out of memory)." -> openCollection rejects with
//   "OPFS unavailable: UnknownError: ...".
// - persistent context (launchPersistentContext): getFileHandle works, but
//   `createSyncAccessHandle()` in a Worker fails: "NotSupportedError: Backend does not
//   support this operation".
// So these tests are fixme for WebKit on Windows only; they run on WebKit elsewhere.
test.fixme(
  ({ browserName }) => browserName === "webkit" && process.platform === "win32",
  "Windows WebKit has no usable OPFS sync access handles (see comment above)",
);

async function load(page: Page): Promise<void> {
  await page.goto("/spike.html");
  await page.waitForFunction(() => window.spike !== undefined);
}

function file(files: Record<string, OpfsFile | { error: string }>, name: string): OpfsFile {
  const entry = files[name];
  if (!entry || "error" in entry) {
    throw new Error(`${name} in OPFS: ${JSON.stringify(entry)} (all: ${JSON.stringify(files)})`);
  }
  return entry;
}

test("note persists across reload", async ({ page }) => {
  await load(page);
  await page.evaluate(async () => {
    await window.spike.openCollection();
    await window.spike.addBasicNote("hello", "world");
  });
  // The reload drops the page and its engine Worker without closing the collection.
  await page.reload();
  await page.waitForFunction(() => window.spike !== undefined);
  const count = await page.evaluate(async () => {
    await window.spike.openCollection();
    return window.spike.searchCount("hello");
  });
  expect(count).toBe(1);
});

test("survives worker termination after answer", async ({ page }) => {
  await load(page);
  const cardId = await page.evaluate(async () => {
    await window.spike.openCollection();
    await window.spike.addBasicNote("kill me", "later");
    const cid = await window.spike.answerFirstGood();
    // worker.terminate(), with the collection still open.
    window.spike.kill();
    return cid;
  });
  const reps = await page.evaluate(async (cid) => {
    await window.spike.openCollection();
    return window.spike.cardReps(cid);
  }, cardId);
  expect(reps).toBe(1);
});

test("no full-file rewrite", async ({ page }) => {
  test.setTimeout(600_000);
  await load(page);
  const SEED_BYTES = 50 * 1024 * 1024;
  await page.evaluate(async (bytes) => {
    await window.spike.openCollection();
    await window.spike.seed(bytes);
    // Close and reopen, so the WAL is checkpointed into collection.anki2 and starts empty.
    await window.spike.closeCollection();
    await window.spike.openCollection();
  }, SEED_BYTES);

  const before = await page.evaluate(() => window.spike.opfsFiles());
  const usageBefore = await page.evaluate(() => window.spike.storageUsage());
  // Make any write to collection.anki2 show up as a newer lastModified.
  await page.waitForTimeout(50);
  await page.evaluate(() => window.spike.answerFirstGood());
  const after = await page.evaluate(() => window.spike.opfsFiles());
  const usageAfter = await page.evaluate(() => window.spike.storageUsage());

  const db0 = file(before, "collection.anki2");
  const db1 = file(after, "collection.anki2");
  const wal0 = before["collection.anki2-wal"] ? file(before, "collection.anki2-wal").size : 0;
  const wal1 = file(after, "collection.anki2-wal").size;
  console.log(
    JSON.stringify({
      dbBytes: db1.size,
      dbLastModifiedBefore: db0.lastModified,
      dbLastModifiedAfter: db1.lastModified,
      walBytesBefore: wal0,
      walBytesAfter: wal1,
      usageDelta: usageAfter.usedBytes - usageBefore.usedBytes,
    }),
  );
  // The seeded collection really is big.
  expect(db1.size).toBeGreaterThan(SEED_BYTES);
  // The answer did not touch the collection file at all (no rewrite, no checkpoint)...
  expect(db1.lastModified).toBe(db0.lastModified);
  expect(db1.size).toBe(db0.size);
  // ...it was appended to the WAL, and that append is small.
  expect(wal1).toBeGreaterThan(wal0);
  expect(wal1 - wal0).toBeLessThan(1024 * 1024);
  // Positive evidence that only a little was written: the origin's storage grew by
  // less than 1 MiB (a rewrite of the >50 MiB file would show up here).
  expect(usageAfter.usedBytes - usageBefore.usedBytes).toBeLessThan(1024 * 1024);
});

test("openCollection again while open is a no-op", async ({ page }) => {
  await load(page);
  const count = await page.evaluate(async () => {
    await window.spike.openCollection();
    await window.spike.addBasicNote("still open");
    // A second openCollection RPC would fail: rslib refuses to open an open collection.
    await Promise.all([window.spike.openCollection(), window.spike.openCollection()]);
    return window.spike.searchCount("still open");
  });
  expect(count).toBe(1);
});
