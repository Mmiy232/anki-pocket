// Browser tests for the Decks screen and in-app import (Phase 2a Task 4).
// Run: npx playwright test decks
// Decks come from scripts/make-test-decks.py (testdata/, git-ignored):
// small.apkg = "Pocket Small", 20 new notes; nested.apkg = "Pocket Nested" with the
// subdecks Child (3 new), Child::Grandchild (2 new) and Later (2 studied: nothing due).
// Each test gets a fresh browser context, so the collection starts empty.
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";

const TESTDATA = fileURLToPath(new URL("../../testdata/", import.meta.url));
const SMALL = `${TESTDATA}small.apkg`;
const NESTED = existsSync(`${TESTDATA}current/nested.apkg`) ? `${TESTDATA}current/nested.apkg` : `${TESTDATA}nested.apkg`;

test.fixme(
  ({ browserName }) => browserName === "webkit" && process.platform === "win32",
  "Windows WebKit has no usable OPFS sync access handles (see storage.browser.test.ts)",
);

test.beforeAll(() => {
  for (const deck of [SMALL, NESTED]) {
    if (!existsSync(deck)) {
      throw new Error(`${deck} missing: run scripts/make-test-decks.py in WSL (see its header)`);
    }
  }
});

/** Opens the app and waits until the Decks screen has loaded its deck list. */
async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-decks-state=loaded]")).toBeVisible();
}

/** Picks `path` with the Decks screen's Import button (the file chooser). */
async function pickWithImport(page: Page, path: string): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import", exact: true }).first().click();
  await (await chooser).setFiles(path);
}

/** Imports `path` through the Import button and closes the sheet once it says how it went. */
async function importDeck(page: Page, path: string, result: RegExp | string): Promise<void> {
  await pickWithImport(page, path);
  const sheet = page.getByRole("dialog", { name: "Import" });
  await expect(sheet.getByText(result)).toBeVisible({ timeout: 60_000 });
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();
}

/** The row of a deck, by its full name ("Parent::Child"). */
function deckRow(page: Page, fullName: string): Locator {
  return page.locator(`[data-deck="${fullName}"]`);
}

/** The engine's counts for a deck (review.ts deckCounts), by the deck id on its row. */
async function engineCounts(page: Page, fullName: string) {
  const id = await deckRow(page, fullName).getAttribute("data-deck-id");
  expect(id).toBeTruthy();
  return page.evaluate((did) => window.__pocket!.deckCounts(BigInt(did)), id!);
}

/** The row shows exactly the engine's new / learn / due counts. */
async function expectCounts(page: Page, fullName: string): Promise<void> {
  const counts = await engineCounts(page, fullName);
  const row = deckRow(page, fullName);
  await expect(row.locator("[data-count=new]")).toHaveText(`${counts.newCount} new`);
  await expect(row.locator("[data-count=learn]")).toHaveText(`${counts.learnCount} learning`);
  await expect(row.locator("[data-count=due]")).toHaveText(`${counts.reviewCount} due`);
}

test("deck tree lists imported decks with counts", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openApp(page);
  // An empty collection: a friendly empty state with its own Import button.
  await expect(page.getByText("No decks yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Import", exact: true })).toHaveCount(2);

  await importDeck(page, SMALL, "20 notes added, 0 updated");
  const row = deckRow(page, "Pocket Small");
  await expect(row).toBeVisible();
  await expect(page.getByText("No decks yet")).toHaveCount(0);
  await expect(row.getByRole("button", { name: /^Pocket Small/ })).toBeVisible();
  await expectCounts(page, "Pocket Small");
  await expect(row.locator("[data-count=new]")).toHaveText("20 new");
  // Zero counts are dim; the others are in their colour.
  const colour = (kind: string) => row.locator(`[data-count=${kind}]`).evaluate((el) => getComputedStyle(el).color);
  expect(await colour("learn")).toBe(await colour("due"));
  expect(await colour("new")).not.toBe(await colour("learn"));
  // The studied-today line under the list.
  await expect(page.getByTestId("studied-today")).toHaveText(/^Studied 0 cards in 0 seconds today/);

  // Tapping the deck opens its study screen with the deck id.
  const id = await row.getAttribute("data-deck-id");
  await row.getByRole("button", { name: /^Pocket Small/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pocket Small" })).toBeVisible();
  const current = await page.evaluate(() => window.__pocket!.nav.current);
  expect(current.name).toBe("study");
  expect(current.props?.deckId).toBe(BigInt(id!));
  await page.getByRole("button", { name: "Decks" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("subdecks indent and collapse", async ({ page }) => {
  await openApp(page);
  await importDeck(page, NESTED, "7 notes added, 0 updated");
  const names = ["Pocket Nested", "Pocket Nested::Child", "Pocket Nested::Child::Grandchild", "Pocket Nested::Later"];
  for (const name of names) {
    await expect(deckRow(page, name)).toBeVisible();
    await expectCounts(page, name);
  }
  // Parents count their subdecks; Later (studied, imported with its progress) has
  // nothing due today and shows dim zeros.
  await expect(deckRow(page, "Pocket Nested").locator("[data-count=new]")).toHaveText("5 new");
  const later = deckRow(page, "Pocket Nested::Later");
  await expect(later.locator("[data-count=new]")).toHaveText("0 new");
  await expect(later.locator("[data-count=learn]")).toHaveText("0 learning");
  await expect(later.locator("[data-count=due]")).toHaveText("0 due");
  await expect(later.locator(".count.zero")).toHaveCount(3);

  // Study one card of Grandchild: the list reloads when the screen comes back into
  // view, as after a study screen.
  const grandchildId = await deckRow(page, "Pocket Nested::Child::Grandchild").getAttribute("data-deck-id");
  await page.evaluate(async (id) => {
    const next = await window.__pocket!.nextCard(BigInt(id));
    await window.__pocket!.answer(next!.card, 3);
  }, grandchildId!);
  await page.evaluate(() => window.__pocket!.nav.push({ name: "placeholder", props: { title: "Other" } }));
  await expect(page.getByRole("heading", { level: 1, name: "Other" })).toBeVisible();
  await page.evaluate(() => window.__pocket!.nav.pop());
  await expect(deckRow(page, "Pocket Nested::Child::Grandchild").locator("[data-count=new]")).toHaveText("1 new");
  await expect(deckRow(page, "Pocket Nested").locator("[data-count=new]")).toHaveText("4 new");
  for (const name of names) {
    await expectCounts(page, name);
  }

  // Each level is indented further than its parent.
  const nameX = (name: string) =>
    deckRow(page, name)
      .locator(".name")
      .evaluate((el) => el.getBoundingClientRect().x);
  const [x1, x2, x3] = [await nameX(names[0]), await nameX(names[1]), await nameX(names[2])];
  expect(x2).toBeGreaterThan(x1);
  expect(x3).toBeGreaterThan(x2);
  expect(await nameX(names[3])).toBe(x2);

  // The triangle sits in its row, left of the name.
  for (const name of [names[0], names[1]]) {
    const row = (await deckRow(page, name).boundingBox())!;
    const triangle = (await deckRow(page, name).locator(".chevron").boundingBox())!;
    expect(triangle.y).toBeGreaterThan(row.y);
    expect(triangle.y + triangle.height).toBeLessThan(row.y + row.height);
    expect(triangle.x + triangle.width).toBeLessThan(await nameX(name));
  }

  // Only parents have a disclosure button; collapsing hides the subdecks.
  await expect(deckRow(page, "Pocket Nested::Later").getByRole("button", { name: /^(Collapse|Expand)/ })).toHaveCount(0);
  const toggle = page.getByRole("button", { name: "Collapse Pocket Nested", exact: true });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(deckRow(page, "Pocket Nested::Child")).toHaveCount(0);
  await expect(deckRow(page, "Pocket Nested::Later")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Expand Pocket Nested", exact: true })).toHaveAttribute(
    "aria-expanded",
    "false",
  );

  // The collapse is stored in the collection: it survives a reload.
  await page.reload();
  await openApp(page);
  await expect(deckRow(page, "Pocket Nested")).toBeVisible();
  await expect(deckRow(page, "Pocket Nested::Child")).toHaveCount(0);
  await page.getByRole("button", { name: "Expand Pocket Nested", exact: true }).click();
  await expect(deckRow(page, "Pocket Nested::Child")).toBeVisible();
  await expect(deckRow(page, "Pocket Nested::Child::Grandchild")).toBeVisible();
});

test("import from the Decks screen shows the result", async ({ page }) => {
  // Count navigator.storage.persist() calls, and every text the sheet's status shows.
  await page.addInitScript(() => {
    const w = window as unknown as { persistCalls: number; importTexts: string[] };
    w.persistCalls = 0;
    w.importTexts = [];
    const persist = navigator.storage.persist.bind(navigator.storage);
    navigator.storage.persist = () => {
      w.persistCalls++;
      return persist();
    };
    new MutationObserver(() => {
      const text = document.querySelector("[data-testid=import-status]")?.textContent?.trim();
      if (text && w.importTexts.at(-1) !== text) {
        w.importTexts.push(text);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await openApp(page);
  // An empty collection asks nothing (src/app/persist.ts); the first import asks.
  const persistCalls = () => page.evaluate(() => (window as unknown as { persistCalls: number }).persistCalls);
  const persistAtStart = await persistCalls();
  const importButton = page.getByRole("button", { name: "Import", exact: true }).first();
  await pickWithImport(page, SMALL);
  const sheet = page.getByRole("dialog", { name: "Import" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText("20 notes added, 0 updated")).toBeVisible({ timeout: 60_000 });
  await expect(sheet.getByText("small.apkg")).toBeVisible();
  // It showed the copy in bytes, then "Importing…".
  const texts = await page.evaluate(() => (window as unknown as { importTexts: string[] }).importTexts);
  expect(texts.some((t) => /271 KB of 271 KB/.test(t))).toBe(true);
  expect(texts.some((t) => t.includes("Importing…"))).toBe(true);
  expect(await persistCalls()).toBe(persistAtStart + 1);
  // The deck list behind the sheet is already up to date.
  await expect(deckRow(page, "Pocket Small")).toBeAttached();

  // A modal sheet: Tab stays inside it, and closing it gives focus back to Import.
  expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Tab");
    expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Shift+Tab");
  expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(importButton).toBeFocused();

  // A second import asks for persistent storage no more.
  await importDeck(page, SMALL, /^0 notes added/);
  expect(await persistCalls()).toBe(persistAtStart + 1);
});

test("wrong file shows the plain message", async ({ page }, testInfo) => {
  const notDeck = testInfo.outputPath("notes.apkg");
  writeFileSync(notDeck, "These are my notes, not a deck.\n");
  await openApp(page);
  await pickWithImport(page, notDeck);
  const sheet = page.getByRole("dialog", { name: "Import" });
  await expect(sheet.getByText("This file is not an Anki deck (.apkg or .colpkg).", { exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();
  // Nothing was imported.
  await expect(page.getByText("No decks yet")).toBeVisible();
});

test("the update banner is hidden while an import runs", async ({ page }) => {
  await openApp(page);
  // A new version waits (the dev server has no service worker: set as sw.js would).
  await page.evaluate(() => (window.__pocket!.updates.ready = true));
  const banner = page.getByTestId("update-banner");
  await expect(banner).toBeVisible();

  // The engine takes its time with the import: the banner cannot be tapped meanwhile
  // (its reload would stop the engine in the middle of it).
  await page.evaluate(() => window.__pocket!.delayNextCall("importAnkiPackage", 2_500));
  await pickWithImport(page, SMALL);
  const sheet = page.getByRole("dialog", { name: "Import" });
  await expect(sheet.getByText("Importing…")).toBeVisible();
  await expect(banner).toHaveCount(0);
  await expect(sheet.getByText("20 notes added, 0 updated")).toBeVisible({ timeout: 60_000 });
  // Done: it may be offered again.
  await expect(banner).toBeVisible();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(banner).toBeVisible();
});

test("persistent storage is asked for once the collection has decks, also at a later launch", async ({ page }) => {
  // Records navigator.storage.persist() calls (and says not persisted yet).
  await page.addInitScript(() => {
    const w = window as unknown as { persistCalls: number };
    w.persistCalls = 0;
    navigator.storage.persisted = async () => false;
    navigator.storage.persist = async () => {
      w.persistCalls++;
      return false;
    };
  });
  const calls = () => page.evaluate(() => (window as unknown as { persistCalls: number }).persistCalls);
  await openApp(page);
  // An empty collection: nothing worth keeping yet.
  await page.waitForTimeout(500);
  expect(await calls()).toBe(0);
  await importDeck(page, SMALL, "20 notes added, 0 updated");
  await expect.poll(calls).toBe(1);
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Decks" }).click();
  await page.waitForTimeout(500);
  expect(await calls()).toBe(1); // once per launch

  // The next launch: the collection has decks, so it asks again (iOS may not have granted it).
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible({ timeout: 60_000 });
  await expect(deckRow(page, "Pocket Small")).toBeVisible();
  await expect.poll(calls).toBe(1);
});
