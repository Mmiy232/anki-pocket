// Browser tests for the Study screen's extras (Phase 2a Task 6): undo, the card menu
// (flag, mark, bury, suspend, card info), sound and tap zones, and the settings that
// change the study screen. Run: npx playwright test study-extras
// Decks come from scripts/make-test-decks.py (testdata/, git-ignored):
// small.apkg = "Pocket Small", 20 new Basic notes, the first `ما هو القلب؟<br><img src="قلب.jpg">`,
// then "Pocket Small question 1", 2, ...;
// progress.apkg = "Pocket Progress", 3 cards studied before and due today, 2 new a day;
// sound.apkg = "Pocket Sound": "Sound card[sound:beep.mp3]" / "Sound answer[sound:chime.mp3]",
// "[sound:beep.mp3]" alone, a TTS card, and "Missing sound card[sound:missing.mp3]".
// Each test gets a fresh browser context, so the collection starts empty.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";

const TESTDATA = fileURLToPath(new URL("../../testdata/", import.meta.url));
const SMALL = `${TESTDATA}small.apkg`;
const PROGRESS = existsSync(`${TESTDATA}current/progress.apkg`) ? `${TESTDATA}current/progress.apkg` : `${TESTDATA}progress.apkg`;
const SOUND = `${TESTDATA}sound.apkg`;

const HEART = "ما هو القلب؟";

test.fixme(
  ({ browserName }) => browserName === "webkit" && process.platform === "win32",
  "Windows WebKit has no usable OPFS sync access handles (see storage.browser.test.ts)",
);

test.beforeAll(() => {
  for (const deck of [SMALL, PROGRESS, SOUND]) {
    if (!existsSync(deck)) {
      throw new Error(`${deck} missing: run scripts/make-test-decks.py in WSL (see its header)`);
    }
  }
});

/** Opens the app (errors of the page are collected in `errors`). */
async function openApp(page: Page, errors: string[] = []): Promise<void> {
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-decks-state=loaded]")).toBeVisible();
}

/** Imports `path` through the Decks screen's Import button. */
async function importDeck(page: Page, path: string): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import", exact: true }).first().click();
  await (await chooser).setFiles(path);
  const sheet = page.getByRole("dialog", { name: "Import" });
  await expect(sheet.getByText(/notes? added/)).toBeVisible({ timeout: 60_000 });
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();
}

function deckRow(page: Page, fullName: string): Locator {
  return page.locator(`[data-deck="${fullName}"]`);
}

/** Opens a deck's study screen from the Decks screen; returns the deck id. */
async function study(page: Page, fullName: string): Promise<string> {
  const id = (await deckRow(page, fullName).getAttribute("data-deck-id"))!;
  await deckRow(page, fullName).locator(".deck-button").click();
  return id;
}

/** Back from the study screen to Decks. */
async function backToDecks(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Decks", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible();
}

function card(page: Page): FrameLocator {
  return page.frameLocator("[data-testid=card-frame]");
}

/** The card shows `text` (and its scripts have run: the frame said it is ready). */
async function expectCard(page: Page, text: string | RegExp): Promise<void> {
  await expect(card(page).locator("#qa")).toContainText(text);
  await expect(page.locator("[data-testid=card-frame][data-ready]")).toBeAttached();
  await settled(page);
}

/**
 * Waits until nothing on the app's screen moves (the Study screen's 380 ms slide-in, the
 * tab bar sliding away). A click in the card frame needs it: Playwright checks that the
 * element is still within the frame, not that the frame is still, so a click during the
 * slide lands beside a link (a tap on the card, which shows the answer).
 */
async function settled(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

function showAnswer(page: Page): Locator {
  return page.getByRole("button", { name: "Show Answer" });
}

function answerButton(page: Page, name: "Again" | "Hard" | "Good" | "Easy"): Locator {
  return page.locator(`[data-answer="${name}"]`);
}

async function answerWith(page: Page, name: "Again" | "Hard" | "Good" | "Easy"): Promise<void> {
  await showAnswer(page).click();
  await answerButton(page, name).click();
}

function engineCounts(page: Page, id: string) {
  return page.evaluate((did) => window.__pocket!.deckCounts(BigInt(did)), id);
}

/** The counts line of the study screen, as "new/learn/due". */
async function shownCounts(page: Page): Promise<string> {
  const counts = page.getByTestId("study-counts");
  const values = await Promise.all(
    ["new", "learn", "due"].map((kind) => counts.locator(`[data-count=${kind}]`).textContent()),
  );
  return values.join("/");
}

/** Opens the card menu (More) and returns its sheet. */
async function openMenu(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "More" }).click();
  const sheet = page.getByRole("dialog", { name: "Card" });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Chooses `action` in the card menu; the menu closes. */
async function menu(page: Page, action: string | RegExp): Promise<void> {
  const sheet = await openMenu(page);
  await sheet.getByRole("button", { name: action, exact: typeof action === "string" }).click();
  await expect(sheet).toBeHidden();
}

/** Opens the Settings tab (from a tab's first screen). */
async function openSettings(page: Page): Promise<void> {
  await page.getByRole("tab", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
}

async function openDecksTab(page: Page): Promise<void> {
  await page.getByRole("tab", { name: "Decks" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible();
}

test("undo restores the previous card and counts", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  const id = await study(page, "Pocket Small");
  await expectCard(page, HEART);
  const undo = page.getByRole("button", { name: "Undo" });
  // The import can be undone in the engine, but not from here: nothing was done on this screen yet.
  await expect(undo).toBeDisabled();

  await answerWith(page, "Good");
  await expectCard(page, "Pocket Small question 1");
  expect(await shownCounts(page)).toBe("19/1/0");
  await expect(undo).toBeEnabled();
  await undo.click();

  // The answered card is back, on its question side, with the counts from before.
  await expectCard(page, HEART);
  await expect(showAnswer(page)).toBeVisible();
  await expect.poll(() => shownCounts(page)).toBe("20/0/0");
  expect(await engineCounts(page, id)).toEqual({ newCount: 20, learnCount: 0, reviewCount: 0 });
  await expect(undo).toBeDisabled();

  // It can be answered again (once).
  await answerWith(page, "Easy");
  await expectCard(page, "Pocket Small question 1");
  expect(await engineCounts(page, id)).toEqual({ newCount: 19, learnCount: 0, reviewCount: 0 });
});

test("a menu choice that changes nothing gives Undo nothing to undo", async ({ page }) => {
  // The import is on the engine's undo stack; the study screen must never reach it.
  await openApp(page);
  await importDeck(page, SMALL);
  const id = await study(page, "Pocket Small");
  await expectCard(page, HEART);
  const undo = page.getByRole("button", { name: "Undo" });
  // "No Flag" on a card without a flag, then the flag it already has: no change either time.
  await menu(page, "No Flag");
  await menu(page, "Red Flag");
  await expect(undo).toBeEnabled();
  await menu(page, "Red Flag");
  await undo.click();
  await expect(page.getByTestId("card-flag")).toHaveCount(0);
  await expect(undo).toBeDisabled();
  // Mark, then unmark: two changes, undone one by one.
  await menu(page, "Mark Note");
  await menu(page, "Unmark Note");
  await undo.click();
  await expect(page.getByTestId("card-marked")).toBeVisible();
  await undo.click();
  await expect(page.getByTestId("card-marked")).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await page.waitForTimeout(300);
  await expect(undo).toBeDisabled();
  expect(await engineCounts(page, id)).toEqual({ newCount: 20, learnCount: 0, reviewCount: 0 });
  await backToDecks(page);
  await expect(deckRow(page, "Pocket Small")).toBeVisible();
});

test("undo after a flag, a bury and a suspend brings the card back", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  const id = await study(page, "Pocket Small");
  await expectCard(page, HEART);
  const undo = page.getByRole("button", { name: "Undo" });

  await menu(page, "Blue Flag");
  await expect(page.getByTestId("card-flag")).toHaveAttribute("data-flag", "4");
  await undo.click();
  await expect(page.getByTestId("card-flag")).toHaveCount(0);
  await expectCard(page, HEART);

  await menu(page, "Bury Card");
  await expectCard(page, "Pocket Small question 1");
  await undo.click();
  await expectCard(page, HEART);
  await expect.poll(() => shownCounts(page)).toBe("20/0/0");

  await menu(page, "Suspend Note");
  await expectCard(page, "Pocket Small question 1");
  await undo.click();
  await expectCard(page, HEART);
  expect(await engineCounts(page, id)).toEqual({ newCount: 20, learnCount: 0, reviewCount: 0 });
  await expect(undo).toBeDisabled();
});

test("an undo that timed out after the engine undid it is not sent again", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  const id = await study(page, "Pocket Small");
  await expectCard(page, HEART);
  await answerWith(page, "Good");
  await expectCard(page, "Pocket Small question 1");
  const undo = page.getByRole("button", { name: "Undo" });
  // The engine undoes the answer, then the call times out (the engine restarts).
  await page.evaluate(() => window.__pocket!.failNextCall("undo", "", { afterEngine: true, timeout: true }));
  await undo.click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Couldn't undo");
  await expect(page.getByRole("status").filter({ hasText: "Restarting…" })).toBeHidden({ timeout: 60_000 });
  expect(await engineCounts(page, id)).toEqual({ newCount: 20, learnCount: 0, reviewCount: 0 });
  // Try again shows where the collection is; nothing more is undone (the import stays).
  await alert.getByRole("button", { name: "Try again" }).click();
  await expectCard(page, HEART);
  await expect(alert).toHaveCount(0);
  await expect(undo).toBeDisabled();
  expect(await engineCounts(page, id)).toEqual({ newCount: 20, learnCount: 0, reviewCount: 0 });
});

test("flag shows on the card and persists", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  await study(page, "Pocket Small");
  await expectCard(page, HEART);
  const strip = page.getByTestId("card-flag");
  await expect(strip).toHaveCount(0);

  // The menu offers the seven flags and none.
  const sheet = await openMenu(page);
  for (const name of ["Red", "Orange", "Green", "Blue", "Pink", "Turquoise", "Purple", "No Flag"]) {
    await expect(sheet.getByRole("button", { name: name === "No Flag" ? name : `${name} Flag`, exact: true })).toBeVisible();
  }
  await sheet.getByRole("button", { name: "Green Flag", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(strip).toBeVisible();
  await expect(strip).toHaveAttribute("data-flag", "3");
  expect((await strip.boundingBox())!.height).toBeGreaterThanOrEqual(3);

  // Saved in the collection: still there when the card comes back.
  await backToDecks(page);
  await study(page, "Pocket Small");
  await expectCard(page, HEART);
  await expect(strip).toHaveAttribute("data-flag", "3");
  // The menu shows the card's flag as chosen.
  const again = await openMenu(page);
  await expect(again.getByRole("button", { name: "Green Flag", exact: true })).toHaveAttribute("aria-pressed", "true");
  await again.getByRole("button", { name: "No Flag", exact: true }).click();
  await expect(strip).toHaveCount(0);
  await backToDecks(page);
  await study(page, "Pocket Small");
  await expectCard(page, HEART);
  await expect(strip).toHaveCount(0);
});

test("mark toggles the marked tag", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  await study(page, "Pocket Small");
  await expectCard(page, HEART);
  const noteId = (await page.locator("[data-note-id]").getAttribute("data-note-id"))!;
  const marked = () => page.evaluate((nid) => window.__pocket!.isMarked(BigInt(nid)), noteId);
  const star = page.getByTestId("card-marked");
  await expect(star).toHaveCount(0);
  expect(await marked()).toBe(false);

  await menu(page, "Mark Note");
  await expect(star).toBeVisible();
  expect(await marked()).toBe(true);

  await menu(page, "Unmark Note");
  await expect(star).toHaveCount(0);
  expect(await marked()).toBe(false);
});

test("bury removes the card from today's queue", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  const id = await study(page, "Pocket Small");
  await expectCard(page, HEART);

  await menu(page, "Bury Card");
  await expectCard(page, "Pocket Small question 1");
  await expect.poll(() => shownCounts(page)).toBe("19/0/0");
  await menu(page, "Bury Note");
  await expectCard(page, "Pocket Small question 2");
  await expect.poll(() => shownCounts(page)).toBe("18/0/0");
  expect(await engineCounts(page, id)).toEqual({ newCount: 18, learnCount: 0, reviewCount: 0 });

  // Not back today.
  await backToDecks(page);
  await expect(deckRow(page, "Pocket Small").locator("[data-count=new]")).toHaveText("18 new");
  await study(page, "Pocket Small");
  await expectCard(page, "Pocket Small question 2");
});

test("suspend hides the card from study", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  const id = await study(page, "Pocket Small");
  await expectCard(page, HEART);

  await menu(page, "Suspend Card");
  await expectCard(page, "Pocket Small question 1");
  await menu(page, "Suspend Note");
  await expectCard(page, "Pocket Small question 2");
  await expect.poll(() => shownCounts(page)).toBe("18/0/0");
  expect(await engineCounts(page, id)).toEqual({ newCount: 18, learnCount: 0, reviewCount: 0 });

  await backToDecks(page);
  await study(page, "Pocket Small");
  await expectCard(page, "Pocket Small question 2");
});

test("card info shows added date and reviews", async ({ page }) => {
  await openApp(page);
  await importDeck(page, PROGRESS);
  await study(page, "Pocket Progress");
  // A card studied before (a review due today): answer new cards until one comes.
  const counts = page.getByTestId("study-counts");
  for (let i = 0; i < 3; i++) {
    await expect(page.locator("[data-testid=card-frame][data-ready]")).toBeAttached();
    if ((await counts.locator("[aria-current=true]").getAttribute("data-count")) === "due") {
      break;
    }
    await answerWith(page, "Easy");
  }
  await expect(counts.locator("[aria-current=true]")).toHaveAttribute("data-count", "due");
  const question = (await card(page).locator("#qa").textContent())!.trim();

  await menu(page, "Card Info");
  await expect(page.getByRole("heading", { level: 1, name: "Card Info" })).toBeVisible();
  const info = page.locator("[data-screen=card-info]");
  const value = (label: string) => info.locator(`[data-info="${label}"]`);
  // Added: the day the card was made (Anki's card ids are its creation time in ms).
  const cardId = (await value("Card ID").textContent())!.trim();
  const added = await page.evaluate(
    (cid) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(new Date(Number(cid))),
    cardId,
  );
  await expect(value("Added")).toHaveText(added);
  await expect(value("Reviews")).toHaveText("1");
  await expect(value("Lapses")).toHaveText("0");
  await expect(value("Deck")).toHaveText("Pocket Progress");
  // "Basic", or "Basic+" when the import renamed it beside the collection's own Basic.
  await expect(value("Note Type")).toHaveText(/^Basic\b/);
  // The review log: the card's first answer (Easy) and the rescheduling that made it due today.
  const log = info.getByTestId("review-log").locator("li");
  await expect(log.first()).toBeVisible();
  await expect(info.getByTestId("review-log")).toContainText("Easy");

  // Back to the same card.
  await page.getByRole("button", { name: "Pocket Progress", exact: true }).click();
  await expect(card(page).locator("#qa")).toHaveText(question);
  await expect(page.getByRole("tablist", { name: "Tabs" })).toBeHidden();
});

/** Records what the app's page plays (the src of each play() call of its media elements). */
async function recordPlays(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (window !== window.top) {
      return;
    }
    const played: string[] = [];
    (window as unknown as { played: string[] }).played = played;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      played.push(this.src);
      return play.call(this);
    };
  });
}

function plays(page: Page): Promise<string[]> {
  return page.evaluate(() => [...(window as unknown as { played: string[] }).played].filter((src) => src.startsWith("blob:")));
}

test("sound card has a play button with a blob audio source", async ({ page }) => {
  await recordPlays(page);
  const errors: string[] = [];
  await openApp(page, errors);
  await importDeck(page, SOUND);
  await study(page, "Pocket Sound");

  // The question's sound: a play button in the card where the tag was, and it plays
  // (the tap on the deck was the user's gesture) from a blob URL of the app.
  await expectCard(page, "Sound card");
  await expect(card(page).locator("#qa")).not.toContainText("[sound:");
  const buttons = card(page).getByRole("button", { name: "Play sound" });
  await expect(buttons).toHaveCount(1);
  await expect(buttons).toBeVisible();
  const audio = page.getByTestId("card-audio");
  await expect(audio).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => plays(page)).toHaveLength(1);
  const [beep] = await plays(page);
  // A real, decodable MP3.
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration)).toBeGreaterThan(0.3);

  // The answer: its own sound plays; the question's button is still there (FrontSide).
  await showAnswer(page).click();
  await expectCard(page, "Sound answer");
  await expect(buttons).toHaveCount(2);
  await expect.poll(() => plays(page)).toHaveLength(2);
  const chime = (await plays(page))[1];
  expect(chime).not.toBe(beep);
  // Replay: the question's sound again.
  await buttons.first().click();
  await expect.poll(() => plays(page)).toHaveLength(3);
  expect((await plays(page))[2]).toBe(beep);
  // A button is no tap: the answer buttons are still there, nothing was answered.
  await expect(answerButton(page, "Good")).toBeVisible();
  await answerButton(page, "Easy").click();

  // A card that is a sound only: its play button is the card.
  await expect(card(page).locator("#qa")).not.toContainText("Sound");
  await expect(page.locator("[data-testid=card-frame][data-ready]")).toBeAttached();
  await expect(buttons).toHaveCount(1);
  await expect(buttons).toBeVisible();
  await expect.poll(() => plays(page)).toHaveLength(4);
  await answerWith(page, "Easy");

  // Text to speech is left out, without an error.
  await expectCard(page, "TTS card");
  await expect(card(page).getByRole("button", { name: "Play sound" })).toHaveCount(0);
  await expect(card(page).locator("#qa")).not.toContainText("Hello");
  await answerWith(page, "Easy");

  // A missing sound file: the card shows, nothing plays.
  await expectCard(page, "Missing sound card");
  await page.waitForTimeout(300);
  expect(await plays(page)).toHaveLength(4);
  expect(errors).toEqual([]);
});

test("tap zones answer when enabled and do nothing when disabled", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  const frame = page.getByTestId("card-frame");
  /** Taps the card at `fraction` of its width, half-way down (after the answer side's 300 ms grace). */
  const tap = async (fraction: number) => {
    await page.waitForTimeout(350);
    const box = (await frame.boundingBox())!;
    await page.mouse.click(box.x + box.width * fraction, box.y + box.height / 2);
  };

  // Off (the default): a tap anywhere shows the answer; on the answer it does nothing.
  const id = await study(page, "Pocket Small");
  await expectCard(page, HEART);
  await tap(0.15);
  await expectCard(page, "القلب عضلة");
  await tap(0.15);
  await tap(0.85);
  await tap(0.5);
  await page.waitForTimeout(500);
  await expect(answerButton(page, "Good")).toBeVisible();
  expect(await engineCounts(page, id)).toEqual({ newCount: 20, learnCount: 0, reviewCount: 0 });

  // On.
  await backToDecks(page);
  await openSettings(page);
  const zones = page.getByRole("switch", { name: "Tap Zones" });
  await expect(zones).not.toBeChecked();
  await zones.click();
  await expect(zones).toBeChecked();
  await openDecksTab(page);
  await study(page, "Pocket Small");
  await expectCard(page, HEART);

  // Centre shows the answer; the right third is Good.
  await tap(0.5);
  await expectCard(page, "القلب عضلة");
  await tap(0.85);
  await expectCard(page, "Pocket Small question 1");
  expect(await engineCounts(page, id)).toEqual({ newCount: 19, learnCount: 1, reviewCount: 0 });
  // Centre on the answer is Good too.
  await tap(0.5);
  await expectCard(page, "answer 1");
  await tap(0.5);
  await expectCard(page, "Pocket Small question 2");
  expect(await engineCounts(page, id)).toEqual({ newCount: 18, learnCount: 2, reviewCount: 0 });
  // A double tap on the question shows the answer, without answering it unseen.
  {
    const box = (await frame.boundingBox())!;
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  }
  await expectCard(page, "answer 2");
  await page.waitForTimeout(400);
  await expect(answerButton(page, "Good")).toBeVisible();
  expect(await engineCounts(page, id)).toEqual({ newCount: 18, learnCount: 2, reviewCount: 0 });
  // The left third is Again.
  await tap(0.15);
  await expectCard(page, "Pocket Small question 3");
  expect(await engineCounts(page, id)).toEqual({ newCount: 17, learnCount: 3, reviewCount: 0 });

  // Still on after a reload (localStorage).
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible({ timeout: 60_000 });
  await openSettings(page);
  await expect(page.getByRole("switch", { name: "Tap Zones" })).toBeChecked();
});

test("settings change the card's text size and the answer buttons' intervals", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  await openSettings(page);
  const size = page.getByTestId("font-scale");
  await expect(size).toHaveText("100%");
  await page.getByRole("button", { name: "Larger card text" }).click();
  await page.getByRole("button", { name: "Larger card text" }).click();
  await expect(size).toHaveText("125%");
  const intervals = page.getByRole("switch", { name: "Show Intervals" });
  await expect(intervals).toBeChecked();
  await intervals.click();
  await expect(intervals).not.toBeChecked();

  await openDecksTab(page);
  await study(page, "Pocket Small");
  await expectCard(page, HEART);
  expect(await card(page).locator("html").evaluate((el) => getComputedStyle(el).zoom)).toBe("1.25");
  await showAnswer(page).click();
  await expect(answerButton(page, "Good")).toBeVisible();
  await expect(answerButton(page, "Good").locator("[data-interval]")).toHaveCount(0);
  await expect(answerButton(page, "Good").locator("[data-label]")).toHaveText("Good");
});
