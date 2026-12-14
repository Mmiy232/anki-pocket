// Browser tests for the Study screen (Phase 2a Task 5). Run: npx playwright test study
// Decks come from scripts/make-test-decks.py (testdata/, git-ignored):
// small.apkg = "Pocket Small", 20 new Basic notes, the first `ما هو القلب؟<br><img src="قلب.jpg">`;
// features.apkg = "Pocket Features", 4 new notes in this order: Arabic, MathJax
// (`\(x^2\)`), a missing picture, a picture named "café & crème.png" (written
// `café &amp; crème.png`); nested.apkg has "Pocket Nested::Later" with nothing due;
// links.apkg = "Pocket Links": a card with a link, two with a <meta> refresh, one with a
// <base href> to another site and an in-card "#x" link, one with an <a> without href, one
// with an SVG link reached only through a <use> instance, one with a checkbox and its label,
// then three SVG links reached through a <use> of a <use> (or of a <g> holding one) inside a
// <summary>, a <button> and a <label>; hint.apkg = "Pocket Hint": one card with a hint field
// ({{hint:Hint}}: a "Hint" link that shows the hidden "Hint text").
// Each test gets a fresh browser context, so the collection starts empty.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";

const TESTDATA = fileURLToPath(new URL("../../testdata/", import.meta.url));
const SMALL = `${TESTDATA}small.apkg`;
const FEATURES = `${TESTDATA}features.apkg`;
const NESTED = existsSync(`${TESTDATA}current/nested.apkg`) ? `${TESTDATA}current/nested.apkg` : `${TESTDATA}nested.apkg`;
const LINKS = `${TESTDATA}links.apkg`;
const HINT = `${TESTDATA}hint.apkg`;

const CONGRATS = "Congratulations! You have finished this deck for now.";

test.fixme(
  ({ browserName }) => browserName === "webkit" && process.platform === "win32",
  "Windows WebKit has no usable OPFS sync access handles (see storage.browser.test.ts)",
);

test.beforeAll(() => {
  for (const deck of [SMALL, FEATURES, NESTED, LINKS, HINT]) {
    if (!existsSync(deck)) {
      throw new Error(`${deck} missing: run scripts/make-test-decks.py in WSL (see its header)`);
    }
  }
});

/** Opens the app (errors of the page and of the card frame are collected in `errors`). */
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

/** The card frame and its `#qa`. */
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

/** Shows the answer and answers `rating`. */
async function answerWith(page: Page, name: "Again" | "Hard" | "Good" | "Easy"): Promise<void> {
  await showAnswer(page).click();
  await answerButton(page, name).click();
}

/** The engine's counts for the deck. */
function engineCounts(page: Page, id: string) {
  return page.evaluate((did) => window.__pocket!.deckCounts(BigInt(did)), id);
}

test("study flow reveals and answers", async ({ page }) => {
  const errors: string[] = [];
  await openApp(page, errors);
  await importDeck(page, SMALL);
  const id = await study(page, "Pocket Small");

  // The deck's name in the bar, the counts with the current card's kind underlined.
  await expect(page.getByRole("heading", { level: 1, name: "Pocket Small" })).toBeVisible();
  await expectCard(page, "ما هو القلب؟");
  const counts = page.getByTestId("study-counts");
  await expect(counts.locator("[data-count=new]")).toHaveText("20");
  await expect(counts.locator("[data-count=learn]")).toHaveText("0");
  await expect(counts.locator("[data-count=due]")).toHaveText("0");
  await expect(counts.locator("[aria-current=true]")).toHaveAttribute("data-count", "new");
  expect(await counts.locator("[data-count=new]").evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe("underline");
  // The tab bar is out of the way while studying.
  await expect(page.getByRole("tablist", { name: "Tabs" })).toBeHidden();

  // Question side: no answer yet, no answer buttons.
  await expect(card(page).locator("#qa")).not.toContainText("القلب عضلة");
  await expect(answerButton(page, "Good")).toHaveCount(0);
  await showAnswer(page).click();
  await expectCard(page, "القلب عضلة تضخ الدم إلى الجسم كله.");
  await expect(showAnswer(page)).toHaveCount(0);
  // Scrolling the card to its answer moves the card only, not the screen around it.
  expect(await page.locator("[data-screen=study]").evaluate((el) => el.scrollTop)).toBe(0);
  expect((await page.getByRole("heading", { level: 1, name: "Pocket Small" }).boundingBox())!.y).toBeGreaterThanOrEqual(0);
  await answerButton(page, "Good").click();

  // The next card; the first one is now learning.
  await expectCard(page, "Pocket Small question 1");
  await expect(counts.locator("[data-count=new]")).toHaveText("19");
  await expect(counts.locator("[data-count=learn]")).toHaveText("1");
  expect(await engineCounts(page, id)).toEqual({ newCount: 19, learnCount: 1, reviewCount: 0 });

  // Tapping the card shows the answer too.
  await card(page).locator("body").click();
  await expectCard(page, "answer 1");
  await expect(answerButton(page, "Easy")).toBeVisible();
  await answerButton(page, "Easy").click();
  await expectCard(page, "Pocket Small question 2");
  expect(await engineCounts(page, id)).toEqual({ newCount: 18, learnCount: 1, reviewCount: 0 });

  // Back to the deck list, which shows the new counts and the tab bar.
  await page.getByRole("button", { name: "Decks", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible();
  await expect(deckRow(page, "Pocket Small").locator("[data-count=new]")).toHaveText("18 new");
  await expect(page.getByRole("tablist", { name: "Tabs" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("intervals shown above the buttons", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  const id = await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  // What the engine promises for this card (nextCard renders it again: release that copy).
  const intervals = await page.evaluate(async (did) => {
    const next = (await window.__pocket!.nextCard(BigInt(did)))!;
    next.release();
    return next.intervals;
  }, id);
  expect(intervals[0]).toBe("<1m");
  await showAnswer(page).click();
  const names = ["Again", "Hard", "Good", "Easy"] as const;
  for (const [i, name] of names.entries()) {
    const button = answerButton(page, name);
    await expect(button).toBeVisible();
    await expect(button.locator("[data-interval]")).toHaveText(intervals[i]);
    await expect(button.locator("[data-label]")).toHaveText(name);
    // The interval sits above the button's name, in the same column.
    const interval = (await button.locator("[data-interval]").boundingBox())!;
    const label = (await button.locator("[data-label]").boundingBox())!;
    expect(interval.y + interval.height).toBeLessThanOrEqual(label.y + 1);
    expect(Math.abs(interval.x + interval.width / 2 - (label.x + label.width / 2))).toBeLessThan(2);
  }
  // Four columns, left to right, each a comfortable touch target.
  const boxes = await Promise.all(names.map(async (name) => (await answerButton(page, name).boundingBox())!));
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i].x).toBeGreaterThan(boxes[i - 1].x);
    expect(boxes[i].y).toBe(boxes[0].y);
  }
  for (const box of boxes) {
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  // Each in its colour: Again red, Hard orange, Good green, Easy blue.
  const colours = await Promise.all(
    names.map((name) => answerButton(page, name).locator("[data-label]").evaluate((el) => getComputedStyle(el).color)),
  );
  expect(new Set(colours).size).toBe(4);
});

test("Arabic card renders right-to-left", async ({ page }) => {
  await openApp(page);
  await importDeck(page, FEATURES);
  await study(page, "Pocket Features");
  await expectCard(page, "ما هي الرئة؟");
  const qa = card(page).locator("#qa");
  await expect(qa).toHaveAttribute("dir", "auto");
  expect(await qa.evaluate((el) => getComputedStyle(el).direction)).toBe("rtl");
  // The card frame has Anki's reviewer CSS and the card's template class.
  expect(await card(page).locator("body").getAttribute("class")).toBe("card card1");
  expect(await card(page).locator("body").evaluate((el) => getComputedStyle(el).marginTop)).toBe("20px");
});

test("MathJax renders", async ({ page }) => {
  const errors: string[] = [];
  // MathJax's console noise in the frame (no storage in an opaque origin, version checks) is silenced.
  const noise: string[] = [];
  page.on("console", (message) => {
    if (/MathJax|No version information|localStorage/i.test(message.text())) {
      noise.push(message.text());
    }
  });
  await openApp(page, errors);
  await importDeck(page, FEATURES);
  await study(page, "Pocket Features");
  await expectCard(page, "ما هي الرئة؟");
  await answerWith(page, "Easy");
  await expectCard(page, /x/);
  const math = card(page).locator("mjx-container");
  await expect(math).toHaveCount(1);
  // Typeset in CommonHTML with MathJax's own font (no "\(" left).
  await expect(card(page).locator("#qa")).not.toContainText("\\(");
  await expect.poll(() => card(page).locator("mjx-c").count()).toBeGreaterThan(0);
  const fontLoaded = await card(page)
    .locator("body")
    .evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].some((f) => f.family.includes("MJXTEX") && f.status === "loaded");
    });
  expect(fontLoaded).toBe(true);
  // The answer side: inline and display math.
  await showAnswer(page).click();
  await expectCard(page, /9/);
  await expect(math).toHaveCount(3);
  await expect(card(page).locator("mjx-container[display=true]")).toHaveCount(1);
  expect(errors).toEqual([]);
  expect(noise).toEqual([]);
});

test("a card without math loads no MathJax", async ({ page }) => {
  // The app's window records what the card page asks for.
  await page.addInitScript(() => {
    if (window === window.top) {
      const asked: string[] = [];
      (window as unknown as { asked: string[] }).asked = asked;
      addEventListener("message", (event) => {
        const type = (event.data as { pocketCard?: unknown } | null)?.pocketCard;
        if (typeof type === "string") {
          asked.push(type);
        }
      });
    }
  });
  await openApp(page);
  await importDeck(page, FEATURES);
  await study(page, "Pocket Features");
  await expectCard(page, "ما هي الرئة؟"); // the Arabic card: no \( or \[
  const asked = () => page.evaluate(() => (window as unknown as { asked: string[] }).asked);
  expect(await asked()).toContain("ready");
  expect(await asked()).not.toContain("mathjax");
  expect(await card(page).locator("body").evaluate(() => typeof (window as unknown as { MathJax?: unknown }).MathJax)).toBe("undefined");
  // The math card does load it.
  await answerWith(page, "Easy");
  await expectCard(page, /x/);
  await expect(card(page).locator("mjx-container")).toHaveCount(1);
  expect(await asked()).toContain("mathjax");
});

test("missing and non-ASCII media do not break the card", async ({ page }) => {
  const errors: string[] = [];
  await openApp(page, errors);
  await importDeck(page, FEATURES);
  await study(page, "Pocket Features");
  await expectCard(page, "ما هي الرئة؟");
  await answerWith(page, "Easy");
  await expectCard(page, /x/);
  await answerWith(page, "Easy");

  // The missing picture: the card shows, the picture shows nothing.
  await expectCard(page, "Missing picture");
  const missing = card(page).locator("img");
  await expect(missing).toHaveCount(1);
  await expect(missing).toBeHidden();
  await showAnswer(page).click();
  await expectCard(page, "Nothing is shown above");
  await answerButton(page, "Easy").click();

  // "café & crème.png", written `café &amp; crème.png` in the note.
  await expectCard(page, "Café picture");
  const picture = card(page).locator("img");
  await expect(picture).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(picture).toBeVisible();
  expect(errors).toEqual([]);
});

test("failed answer keeps the card and retry works", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  const id = await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  await showAnswer(page).click();
  await expectCard(page, "القلب عضلة");

  // The next answerCard call fails, as a full disk would.
  await page.evaluate(() => window.__pocket!.failNextCall("answerCard", "database or disk is full"));
  await answerButton(page, "Good").click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Couldn't save your answer");
  await expect(alert).toContainText("database or disk is full");
  // The card stays, with its answer; nothing was saved.
  await expectCard(page, "القلب عضلة");
  expect(await engineCounts(page, id)).toEqual({ newCount: 20, learnCount: 0, reviewCount: 0 });

  await alert.getByRole("button", { name: "Try again" }).click();
  await expectCard(page, "Pocket Small question 1");
  await expect(alert).toHaveCount(0);
  // Answered once, with the rating first chosen (Good: learning).
  expect(await engineCounts(page, id)).toEqual({ newCount: 19, learnCount: 1, reviewCount: 0 });
});

test("a failed load of the next card keeps the answer and retry shows the card", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  const id = await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  await showAnswer(page).click();
  await expectCard(page, "القلب عضلة");

  // The answer is saved; reading the next card fails.
  await page.evaluate(() => window.__pocket!.failNextCall("getQueuedCards", "disk I/O error"));
  await answerButton(page, "Good").click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Couldn't load the next card");
  await expect(alert).toContainText("disk I/O error");
  expect(await engineCounts(page, id)).toEqual({ newCount: 19, learnCount: 1, reviewCount: 0 });
  // No answer buttons meanwhile: the answer is saved and must not be given again.
  await expect(answerButton(page, "Good")).toHaveCount(0);

  await alert.getByRole("button", { name: "Try again" }).click();
  await expectCard(page, "Pocket Small question 1");
  await expect(alert).toHaveCount(0);
  await expect(page.getByTestId("study-counts").locator("[data-count=new]")).toHaveText("19");
  expect(await engineCounts(page, id)).toEqual({ newCount: 19, learnCount: 1, reviewCount: 0 });
});

test("a double tap on an answer button answers once", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  const id = await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  await showAnswer(page).click();
  await answerButton(page, "Good").dblclick();
  await expectCard(page, "Pocket Small question 1");
  expect(await engineCounts(page, id)).toEqual({ newCount: 19, learnCount: 1, reviewCount: 0 });

  // Two clicks in the same task, before the screen can disable the button.
  await showAnswer(page).click();
  await answerButton(page, "Good").evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expectCard(page, "Pocket Small question 2");
  await page.waitForTimeout(500);
  expect(await engineCounts(page, id)).toEqual({ newCount: 18, learnCount: 2, reviewCount: 0 });
  await page.getByRole("button", { name: "Decks", exact: true }).click();
  await expect(page.getByTestId("studied-today")).toHaveText(/^Studied 2 cards in /);
});

test("night mode reaches the card frame", async ({ page }) => {
  // The system is dark and the app's theme is Automatic: the card is in Anki's night mode.
  await page.emulateMedia({ colorScheme: "dark" });
  await openApp(page);
  await importDeck(page, SMALL);
  await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  await expect(card(page).locator("body")).toHaveClass("card card1 nightMode night_mode");
  await expect(card(page).locator("html")).toHaveClass("night-mode");
  expect(await card(page).locator("body").evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgb(255, 255, 255)");

  // The theme set to Light in Settings wins over the system.
  await page.getByRole("button", { name: "Decks", exact: true }).click();
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("radio", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("tab", { name: "Decks" }).click();
  await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  await expect(card(page).locator("body")).toHaveClass("card card1");

  // And Dark wins over a light system.
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByRole("button", { name: "Decks", exact: true }).click();
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("radio", { name: "Dark" }).click();
  await page.getByRole("tab", { name: "Decks" }).click();
  await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  await expect(card(page).locator("body")).toHaveClass("card card1 nightMode night_mode");
});

test("a retry after an answer that was saved does not answer twice", async ({ page }) => {
  // The engine saves the answer, then the call times out (the engine is stopped and
  // restarted): the app cannot tell, shows the error, and the user taps Try again.
  await openApp(page);
  await importDeck(page, SMALL);
  const id = await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  await showAnswer(page).click();
  await expectCard(page, "القلب عضلة");
  await page.evaluate(() => window.__pocket!.failNextCall("answerCard", "", { afterEngine: true, timeout: true }));
  await answerButton(page, "Good").click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Couldn't save your answer");
  await expect(page.getByRole("status").filter({ hasText: "Restarting…" })).toBeHidden({ timeout: 60_000 });
  // It was saved once already.
  expect(await engineCounts(page, id)).toEqual({ newCount: 19, learnCount: 1, reviewCount: 0 });

  // Try again: not sent a second time, and the user moves on to the next card.
  await alert.getByRole("button", { name: "Try again" }).click();
  await expectCard(page, "Pocket Small question 1");
  await expect(alert).toHaveCount(0);
  expect(await engineCounts(page, id)).toEqual({ newCount: 19, learnCount: 1, reviewCount: 0 });
  await page.getByRole("button", { name: "Decks", exact: true }).click();
  await expect(page.getByTestId("studied-today")).toHaveText(/^Studied 1 card in /);
});

/** Records the app page's window.open calls (the card frame's links open through it). */
async function recordOpens(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (window !== window.top) {
      return;
    }
    const opened: string[] = [];
    (window as unknown as { opened: string[] }).opened = opened;
    window.open = (url?: string | URL) => {
      opened.push(String(url));
      return null;
    };
  });
}

/** Requests of the page (and its frames) to any host but the app's. */
function outsideRequests(page: Page): string[] {
  const outside: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if ((url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "localhost") {
      outside.push(request.url());
    }
  });
  return outside;
}

test("links and refreshes in a card stay on the card", async ({ page }) => {
  await recordOpens(page);
  const outside = outsideRequests(page);
  await page.context().route(/^https?:\/\/(?!localhost[:/])/, (route) => route.abort());
  const errors: string[] = [];
  await openApp(page, errors);
  await importDeck(page, LINKS);
  await study(page, "Pocket Links");

  // A link: the card stays; the app opens the link outside (in the browser).
  await expectCard(page, "Source:");
  await card(page).getByRole("link", { name: "example.com" }).click();
  await page.waitForTimeout(500);
  await expectCard(page, "Source:");
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([
    "https://example.com/source",
  ]);
  // A tap on the link is not a tap on the card.
  await expect(showAnswer(page)).toBeVisible();
  await answerWith(page, "Easy");

  // A <meta> refresh, plain and with an entity: neither leaves the card.
  for (const text of ["Refresh card", "Encoded refresh card"]) {
    await expectCard(page, text);
    await page.waitForTimeout(1_500);
    await expectCard(page, text);
    await answerWith(page, "Easy");
  }

  // A <base href> to another site and an in-card link "#x": the link stays in the card
  // (no new page in the frame: the mark set on this one is still there).
  await expectCard(page, "Base card");
  await card(page)
    .locator("body")
    .evaluate(() => ((window as unknown as { mark: number }).mark = 1));
  await card(page).getByRole("link", { name: "Jump" }).click();
  await page.waitForTimeout(1_000);
  expect(await card(page).locator("body").evaluate(() => (window as unknown as { mark?: number }).mark)).toBe(1);
  await expectCard(page, "Base card");
  await expect(showAnswer(page)).toBeVisible();
  await answerWith(page, "Easy");

  // An <a> without href is not a link: a tap on it shows the answer.
  await expectCard(page, "Bare anchor card");
  await card(page).getByText("Plain").click();
  await expectCard(page, "Bare answer");
  await answerButton(page, "Easy").click();

  // An SVG link reached through a <use> (the click lands on the <use>, not the <a>): the
  // frame keeps its page and the app opens the link outside.
  await expectCard(page, "Use card");
  await card(page)
    .locator("body")
    .evaluate(() => ((window as unknown as { mark: number }).mark = 1));
  await card(page).locator("use").click();
  await page.waitForTimeout(1_000);
  expect(await card(page).locator("body").evaluate(() => (window as unknown as { mark?: number }).mark)).toBe(1);
  await expectCard(page, "Use card");
  await expect(showAnswer(page)).toBeVisible();
  await answerWith(page, "Easy");

  await expectCard(page, "Checkbox card");
  await answerWith(page, "Easy");

  // Links behind a <use> of a <use> (or of a <g> holding one) inside a <summary>, a
  // <button> and a <label>: neither button opens them, and the frame keeps its page.
  for (const text of ["Nested use card", "Group use card", "Label use card"]) {
    await expectCard(page, text);
    await card(page)
      .locator("body")
      .evaluate(() => ((window as unknown as { mark: number }).mark = 1));
    const use = card(page).locator("svg > use");
    await use.click();
    await use.click({ button: "middle" });
    await page.waitForTimeout(1_000);
    expect(await card(page).locator("body").evaluate(() => (window as unknown as { mark?: number }).mark)).toBe(1);
    await expectCard(page, text);
    await expect(showAnswer(page)).toBeVisible();
    await answerWith(page, "Easy");
  }

  await expect(page.getByText(CONGRATS)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([
    "https://example.com/source",
    "https://example.com/use",
  ]);
  expect(outside).toEqual([]);
  expect(errors).toEqual([]);
});

test("a hint field shows its hint, as in Anki, without showing the answer", async ({ page }) => {
  await recordOpens(page);
  const errors: string[] = [];
  await openApp(page, errors);
  await importDeck(page, HINT);
  await study(page, "Pocket Hint");
  await expectCard(page, "Hint card");
  const hint = card(page).locator("div.hint");
  await expect(hint).toBeHidden();
  await card(page)
    .locator("body")
    .evaluate(() => ((window as unknown as { mark: number }).mark = 1));

  // Anki's own handler (an inline onclick, which the card's CSP blocks): the link goes,
  // the hint shows.
  await card(page).getByRole("link", { name: "Hint" }).click();
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText("Hint text");
  await expect(card(page).locator("a.hint")).toBeHidden();
  // Not a tap (no answer), not a link to open, and the frame keeps its page.
  await page.waitForTimeout(500);
  await expect(showAnswer(page)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([]);
  expect(await card(page).locator("body").evaluate(() => (window as unknown as { mark?: number }).mark)).toBe(1);

  await showAnswer(page).click();
  await expectCard(page, "Hint answer");
  expect(errors).toEqual([]);
});

test("a checkbox in a card still toggles", async ({ page }) => {
  await openApp(page);
  await importDeck(page, LINKS);
  await study(page, "Pocket Links");
  await expectCard(page, "Source:");
  for (let i = 0; i < 6; i++) {
    await expect(page.locator("[data-testid=card-frame][data-ready]")).toBeAttached();
    await answerWith(page, "Easy");
  }
  await expectCard(page, "Checkbox card");
  const box = card(page).getByRole("checkbox");
  await box.click();
  await expect(box).toBeChecked();
  // Its label works too; neither is a tap on the card.
  await card(page).getByText("Tick").click();
  await expect(box).not.toBeChecked();
  await expect(showAnswer(page)).toBeVisible();
  await expect(page.getByText("Checkbox answer")).toHaveCount(0);
});

test("a card frame navigated away is shown again", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  // However the frame got there, a second page in it is not the card: the app puts the card back.
  const frame = page.frame({ url: /^about:srcdoc/ })!;
  await frame.evaluate(() => location.replace("about:blank"));
  await expectCard(page, "ما هو القلب؟");
  await expect(card(page).locator("img")).toHaveAttribute("src", /^blob:null\//);
});

test("messages without the card page's token are ignored", async ({ page }) => {
  await recordOpens(page);
  await openApp(page);
  await importDeck(page, SMALL);
  await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  const answered = await card(page)
    .locator("body")
    .evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          // A page in the frame that is not the app's card page (it has no token).
          addEventListener("message", (event) => {
            if (event.data?.pocketMedia) {
              resolve(true);
            }
          });
          parent.postMessage({ pocketCard: "media" }, "*");
          parent.postMessage({ pocketCard: "tap" }, "*");
          parent.postMessage({ pocketCard: "link", href: "https://example.com/x" }, "*");
          setTimeout(() => resolve(false), 1_000);
        }),
    );
  expect(answered).toBe(false);
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([]);
  await expect(showAnswer(page)).toBeVisible();
  await expect(answerButton(page, "Good")).toHaveCount(0);
});

test("finished deck shows congrats", async ({ page }) => {
  await openApp(page);
  await importDeck(page, FEATURES);

  // Study every card of a deck (Easy: none comes back today).
  const id = await study(page, "Pocket Features");
  for (const text of ["ما هي الرئة؟", /x/, "Missing picture", "Café picture"]) {
    await expectCard(page, text);
    await answerWith(page, "Easy");
  }
  await expect(page.getByText(CONGRATS)).toBeVisible();
  await expect(page.getByTestId("congrats-studied")).toHaveText(/^Studied 4 cards in .* today/);
  expect(await engineCounts(page, id)).toEqual({ newCount: 0, learnCount: 0, reviewCount: 0 });
  // The congratulations screen took the study screen's place: Back goes to Decks.
  await expect(page.locator("[data-screen=study]")).toHaveCount(0);
  expect(await page.evaluate(() => window.__pocket!.nav.stack().map((e) => e.screen.name))).toEqual(["decks", "congrats"]);
  await page.getByRole("button", { name: "Decks", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible();
  await expect(deckRow(page, "Pocket Features").locator("[data-count=new]")).toHaveText("0 new");

  // A subdeck with nothing due (nested.apkg's Later): straight to the congratulations.
  await importDeck(page, NESTED);
  await study(page, "Pocket Nested::Later");
  await expect(page.getByText(CONGRATS)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-screen=study]")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Later" })).toBeVisible();
  await page.getByRole("button", { name: "Back to Decks" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Tabs" })).toBeVisible();
});

/**
 * Records the blob URLs the app's page makes (not the card frame's own); read them with
 * `appBlobUrls(page)`. The card's media are blob URLs of the app, handed to the frame as
 * Blobs (the frame cannot load the app's URLs): these are what release() frees.
 */
async function recordBlobUrls(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (window !== window.top) {
      return;
    }
    const made: string[] = [];
    (window as unknown as { madeBlobUrls: string[] }).madeBlobUrls = made;
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource) => {
      const url = create(object);
      made.push(url);
      return url;
    };
  });
}

function appBlobUrls(page: Page): Promise<string[]> {
  return page.evaluate(() => [...(window as unknown as { madeBlobUrls: string[] }).madeBlobUrls]);
}

/** "loaded" if the app's page can still read the blob URL, "revoked" if not. */
function blobState(page: Page, url: string): Promise<string> {
  return page.evaluate((u) => fetch(u).then(() => "loaded", () => "revoked"), url);
}

test("blob URLs of the previous card are revoked", async ({ page }) => {
  await recordBlobUrls(page);
  await openApp(page);
  await importDeck(page, SMALL);
  await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  // The picture (قلب.jpg) loads in the sandboxed frame, from the frame's own blob URL.
  const image = card(page).locator("img");
  await expect(image).toHaveAttribute("src", /^blob:null\//);
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  // The app made one blob URL for the card: its only picture.
  const [url, ...others] = await appBlobUrls(page);
  expect(others).toEqual([]);
  expect(await blobState(page, url)).toBe("loaded");

  // Still there on the answer side (the same card), freed once the next card shows.
  await showAnswer(page).click();
  await expectCard(page, "القلب عضلة");
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect(await blobState(page, url)).toBe("loaded");
  await answerButton(page, "Good").click();
  await expectCard(page, "Pocket Small question 1");
  expect(await blobState(page, url)).toBe("revoked");
  // The next card's picture (on its answer side) is the only one alive.
  const live = [];
  for (const made of await appBlobUrls(page)) {
    if ((await blobState(page, made)) === "loaded") {
      live.push(made);
    }
  }
  expect(live).toHaveLength(1);
});

test("leaving the study screen frees the card's blob URLs", async ({ page }) => {
  await recordBlobUrls(page);
  await openApp(page);
  await importDeck(page, SMALL);
  await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  const [url] = await appBlobUrls(page);
  expect(await blobState(page, url)).toBe("loaded");
  await page.getByRole("button", { name: "Decks", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible();
  await expect.poll(() => blobState(page, url)).toBe("revoked");
});

test("the card frame is sandboxed without the app's origin", async ({ page }) => {
  await openApp(page);
  await importDeck(page, SMALL);
  await study(page, "Pocket Small");
  await expectCard(page, "ما هو القلب؟");
  const frame = page.getByTestId("card-frame");
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  // Its scripts run in an opaque origin: no access to the app or its storage.
  const origin = await card(page).locator("body").evaluate(() => {
    let parentReachable = true;
    try {
      void (parent as Window).document.title;
    } catch {
      parentReachable = false;
    }
    return { origin: self.origin, parentReachable };
  });
  expect(origin).toEqual({ origin: "null", parentReachable: false });
});
