// Offline use and safe updates (Phase 2a Task 7), on the GitHub-Pages-like server
// (test/pages-server.mjs: the built site under /anki-pocket/, no COOP/COEP headers).
// The server holds three builds and serves the one a test asks for:
//   a       this build (npm run build: vite build, engine, precache manifest)
//   b       the same with one change (index.html has <meta name="pocket-build" content="b">),
//           so its sw.js has another build hash: a new version
//   legacy  the app as it was before sw.js (commit LEGACY_COMMIT in pages-server.mjs),
//           isolated by coi-sw.js, which is live on the user's iPhone
// `/__pages/network/off` makes the server drop every connection (with the browser
// context offline too), so nothing can come from the network. `/__pages/stale/<mode>`
// plays a CDN edge that still has build a's index.html while serving build b: "always",
// or "plain" (only for the URL without a query; `?v=<build>` gets b's bytes).
// Run: npx playwright test --project=pages-chromium
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type APIRequestContext, type BrowserContext, type FrameLocator, type Locator, type Page } from "@playwright/test";

const TESTDATA = fileURLToPath(new URL("../../testdata/", import.meta.url));
const SMALL = `${TESTDATA}small.apkg`;
const FEATURES = `${TESTDATA}features.apkg`;

const HEART = "ما هو القلب؟";
const BANNER = "Update available — tap to reload";

test.beforeAll(() => {
  for (const deck of [SMALL, FEATURES]) {
    if (!existsSync(deck)) {
      throw new Error(`${deck} missing: run scripts/make-test-decks.py in WSL (see its header)`);
    }
  }
});

/** Which build the server sends from now on. */
async function serve(request: APIRequestContext, build: "a" | "b" | "legacy"): Promise<void> {
  expect((await request.get(`/__pages/serve/${build}`)).ok()).toBe(true);
}

/** A stale CDN edge for index.html while serving build b (see the header). */
async function stale(request: APIRequestContext, mode: "off" | "plain" | "always"): Promise<void> {
  expect((await request.get(`/__pages/stale/${mode}`)).ok()).toBe(true);
}

/** The files of build a, as sw.js precaches them (all but the two workers), sorted. */
function buildFiles(): string[] {
  const dist = fileURLToPath(new URL("../dist-pages/", import.meta.url));
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [relative(dist, path).split(sep).join("/")];
    });
  return walk(dist)
    .filter((file) => file !== "sw.js" && file !== "coi-sw.js")
    .sort();
}

/** The paths (and queries) in this app's cache (there must be exactly one), sorted. */
function cachedPaths(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith("anki-pocket-"));
    if (names.length !== 1) {
      throw new Error(`expected one cache, found ${names.join(", ")}`);
    }
    const keys = await (await caches.open(names[0])).keys();
    return keys.map((request) => {
      const url = new URL(request.url);
      return url.pathname + url.search;
    }).sort();
  });
}

/** Network on or off: the browser context and the server both. */
async function network(context: BrowserContext, request: APIRequestContext, on: boolean): Promise<void> {
  expect((await request.get(`/__pages/network/${on ? "on" : "off"}`)).ok()).toBe(true);
  await context.setOffline(!on);
}

test.beforeEach(async ({ request }) => {
  await serve(request, "a");
  await stale(request, "off");
  expect((await request.get("/__pages/network/on")).ok()).toBe(true);
});

test.afterEach(async ({ request }) => {
  await serve(request, "a");
  await stale(request, "off");
  expect((await request.get("/__pages/network/on")).ok()).toBe(true);
});

async function decksShown(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-decks-state=loaded]")).toBeVisible();
}

/** Opens the app (the first visit registers the service worker and reloads once). */
async function openApp(page: Page, errors: string[] = []): Promise<void> {
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/anki-pocket/");
  await decksShown(page);
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
}

/** The script URL of the worker controlling the page ("" if none). */
function controller(page: Page): Promise<string> {
  return page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? "");
}

/** Waits for sw.js to control the page (it has precached the build). */
async function controlledBySw(page: Page): Promise<void> {
  await expect.poll(() => controller(page), { timeout: 60_000 }).toMatch(/\/anki-pocket\/sw\.js$/);
}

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

/** A deck's count on the Decks screen ("18 new"). */
function count(page: Page, deck: string, kind: "new" | "learn" | "due"): Locator {
  return deckRow(page, deck).locator(`[data-count="${kind}"]`);
}

async function study(page: Page, fullName: string): Promise<void> {
  await deckRow(page, fullName).locator(".deck-button").click();
}

async function backToDecks(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Decks", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible();
}

function card(page: Page): FrameLocator {
  return page.frameLocator("[data-testid=card-frame]");
}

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

function answerButton(page: Page, name: "Again" | "Hard" | "Good" | "Easy"): Locator {
  return page.locator(`[data-answer="${name}"]`);
}

async function answerWith(page: Page, name: "Again" | "Hard" | "Good" | "Easy"): Promise<void> {
  await page.getByRole("button", { name: "Show Answer" }).click();
  await answerButton(page, name).click();
}

/** Marks the page's document: still marked later means it was not reloaded. */
async function mark(page: Page): Promise<void> {
  await page.evaluate(() => ((window as unknown as { marked: boolean }).marked = true));
}

function stillMarked(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { marked?: boolean }).marked === true);
}

function cacheNames(page: Page): Promise<string[]> {
  return page.evaluate(() => caches.keys());
}

/** Asks the browser to look for a new sw.js, as it does when the app comes back to the front. */
async function cameToFront(page: Page): Promise<void> {
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
}

/** A new version is installed and waits for the user. */
async function updateWaiting(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting), { timeout: 60_000 })
    .toBe(true);
}

test("works offline after first load", async ({ page, context, request }) => {
  const errors: string[] = [];
  await openApp(page, errors);
  await controlledBySw(page);
  await importDeck(page, FEATURES);

  await network(context, request, false);
  const failed: string[] = [];
  page.on("requestfailed", (r) => failed.push(`${r.url()} ${r.failure()?.errorText}`));
  const fromFrame: string[] = [];
  page.on("request", (r) => {
    if (r.frame() !== page.mainFrame() && /^https?:/.test(r.url())) {
      fromFrame.push(r.url());
    }
  });
  await page.reload();
  await decksShown(page);
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
  await expect(count(page, "Pocket Features", "new")).toHaveText(/^4 new$/);

  // The service worker answers from its cache with the isolation headers, and keeps
  // Pages' CORS header on Anki's files.
  const headers = await page.evaluate(async () => {
    const response = await fetch(`${location.pathname}anki/reviewer.css`);
    return [response.status, response.headers.get("access-control-allow-origin"), response.headers.get("cross-origin-embedder-policy")];
  });
  expect(headers).toEqual([200, "*", "require-corp"]);

  // Study offline: the card frame (not controlled by the service worker) gets everything
  // from the app, so the card renders fully.
  await study(page, "Pocket Features");
  await expectCard(page, "ما هي الرئة؟");
  // Anki's reviewer.css (body margin 20px) and webview.css (its colour variables).
  expect(await card(page).locator("body").evaluate((el) => getComputedStyle(el).marginTop)).toBe("20px");
  expect(await card(page).locator("body").evaluate((el) => getComputedStyle(el).getPropertyValue("--canvas").trim())).not.toBe("");
  // pocket-card.js runs: a tap on the card shows the answer.
  await page.waitForTimeout(350);
  const box = (await page.getByTestId("card-frame").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(answerButton(page, "Easy")).toBeVisible();
  await answerButton(page, "Easy").click();

  // The MathJax card, typeset with MathJax's own font.
  await expectCard(page, /x/);
  await expect(card(page).locator("mjx-container")).toHaveCount(1);
  await expect(card(page).locator("#qa")).not.toContainText("\\(");
  const fontLoaded = await card(page)
    .locator("body")
    .evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].some((f) => f.family.includes("MJXTEX") && f.status === "loaded");
    });
  expect(fontLoaded).toBe(true);
  await answerWith(page, "Good");
  await expectCard(page, /./);

  await backToDecks(page);
  await expect(count(page, "Pocket Features", "new")).toHaveText(/^2 new$/);
  // Nothing but the build was cached: no deck, no media, nothing fetched at run time.
  expect(await cachedPaths(page)).toEqual(buildFiles().map((file) => `/anki-pocket/${file}`).sort());
  expect(fromFrame).toEqual([]);
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);
});

test("update banner waits for study to end", async ({ page, request }) => {
  const errors: string[] = [];
  await openApp(page, errors);
  await controlledBySw(page);
  await importDeck(page, SMALL);
  await study(page, "Pocket Small");
  await expectCard(page, HEART);
  await answerWith(page, "Good");
  await mark(page);

  // Build B is published while the user studies.
  await serve(request, "b");
  await cameToFront(page);
  await updateWaiting(page);
  await page.waitForTimeout(1_000);
  // On Study: no banner and no reload; studying goes on.
  await expect(page.getByRole("button", { name: BANNER })).toHaveCount(0);
  expect(await stillMarked(page)).toBe(true);
  await expect(page.getByTestId("card-frame")).toBeVisible();
  await answerWith(page, "Good");
  await expectCard(page, /./);
  expect(await stillMarked(page)).toBe(true);
  expect(await page.evaluate(() => document.querySelector('meta[name="pocket-build"]'))).toBeNull();

  // Back on Decks the banner shows; a tap reloads on build B.
  await backToDecks(page);
  const banner = page.getByRole("button", { name: BANNER });
  await expect(banner).toBeVisible();
  expect(await stillMarked(page)).toBe(true);
  const reloaded = page.waitForEvent("load");
  await banner.click();
  await reloaded;
  await decksShown(page);
  expect(await stillMarked(page)).toBe(false);
  await expect(page.locator('meta[name="pocket-build"]')).toHaveAttribute("content", "b");
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
  await controlledBySw(page);
  // Both answers were kept.
  await expect(count(page, "Pocket Small", "new")).toHaveText(/^18 new$/);
  await expect(count(page, "Pocket Small", "learn")).toHaveText(/^2 learning$/);
  await expect(page.getByRole("button", { name: BANNER })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("old caches are removed after update", async ({ page, request }) => {
  await openApp(page);
  await controlledBySw(page);
  // Another project on the same origin (user.github.io/other) has a cache of its own.
  await page.evaluate(() => caches.open("other-project").then((cache) => cache.put("/other/x", new Response("x"))));
  const before = (await cacheNames(page)).filter((name) => name !== "other-project");
  expect(before).toHaveLength(1);
  expect(before[0]).toMatch(/^anki-pocket-[0-9a-f]{16}$/);

  await serve(request, "b");
  await page.reload(); // a launch: the browser looks for a new sw.js
  await decksShown(page);
  await updateWaiting(page);
  const reloaded = page.waitForEvent("load");
  await page.getByRole("button", { name: BANNER }).click();
  await reloaded;
  await decksShown(page);
  await expect(page.locator('meta[name="pocket-build"]')).toHaveAttribute("content", "b");

  await expect.poll(() => cacheNames(page)).toHaveLength(2);
  const after = await cacheNames(page);
  expect(after).toContain("other-project");
  const own = after.filter((name) => name !== "other-project");
  expect(own).toHaveLength(1);
  expect(own[0]).toMatch(/^anki-pocket-[0-9a-f]{16}$/);
  expect(own[0]).not.toBe(before[0]);
});

test("a new version seen through a stale CDN edge is not installed: the old one keeps working", async ({ page, context, request }) => {
  const errors: string[] = [];
  await openApp(page, errors);
  await controlledBySw(page);
  await importDeck(page, SMALL);
  const before = await cacheNames(page);

  // Build b's sw.js, but the edge still sends build a's index.html, by any URL.
  await serve(request, "b");
  await stale(request, "always");
  const state = await page.evaluate(async () => {
    const registration = (await navigator.serviceWorker.getRegistration())!;
    const found = new Promise<ServiceWorker>((resolve) =>
      registration.addEventListener("updatefound", () => resolve(registration.installing!), { once: true }),
    );
    await registration.update();
    const worker = await found;
    await new Promise<void>((resolve) => {
      const settled = () => worker.state !== "installing" && (worker.removeEventListener("statechange", settled), resolve());
      worker.addEventListener("statechange", settled);
      settled();
    });
    return worker.state;
  });
  expect(state).toBe("redundant");
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting ?? null)).toBeNull();
  expect(await cacheNames(page)).toEqual(before); // no cache of build b, a's kept
  await expect(page.getByRole("button", { name: BANNER })).toHaveCount(0);

  // The app keeps working on build a, online and offline.
  await page.reload();
  await decksShown(page);
  expect(await page.evaluate(() => document.querySelector('meta[name="pocket-build"]'))).toBeNull();
  await network(context, request, false);
  await page.reload();
  await decksShown(page);
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
  await expect(count(page, "Pocket Small", "new")).toHaveText(/^20 new$/);
  expect(errors).toEqual([]);
});

test("a stale CDN edge is passed by the cache-busted retry", async ({ page, context, request }) => {
  await openApp(page);
  await controlledBySw(page);
  // The plain URL of index.html is stale; `?v=<build b>` reaches b's bytes.
  await serve(request, "b");
  await stale(request, "plain");
  await cameToFront(page);
  await updateWaiting(page);
  const reloaded = page.waitForEvent("load");
  await page.getByRole("button", { name: BANNER }).click();
  await reloaded;
  await decksShown(page);
  await expect(page.locator('meta[name="pocket-build"]')).toHaveAttribute("content", "b");
  // Stored under the clean URL: offline the cached page is b's.
  await network(context, request, false);
  await page.reload();
  await decksShown(page);
  await expect(page.locator('meta[name="pocket-build"]')).toHaveAttribute("content", "b");
  expect(await cachedPaths(page)).toEqual(buildFiles().map((file) => `/anki-pocket/${file}`).sort());
});

test("an evicted cache is filled again by itself", async ({ page, context, request }) => {
  await openApp(page);
  await controlledBySw(page);
  const [name] = await cacheNames(page);
  // The browser dropped the cache (storage pressure) but kept the worker.
  expect(await page.evaluate((cache) => caches.delete(cache), name)).toBe(true);
  // The next request of a build file misses the cache: the worker fetches it and
  // precaches the build again (verified) in the background.
  expect(await page.evaluate(async () => (await fetch(`${location.pathname}anki/reviewer.css`)).status)).toBe(200);
  await expect.poll(() => cacheNames(page), { timeout: 60_000 }).toEqual([name]);
  await expect.poll(() => cachedPaths(page), { timeout: 60_000 }).toEqual(buildFiles().map((file) => `/anki-pocket/${file}`).sort());
  await network(context, request, false);
  await page.reload();
  await decksShown(page);
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
});

test("a phone on coi-sw.js moves to sw.js without losing isolation or reloading on Study", async ({ page, context, request }) => {
  const errors: string[] = [];
  // The app as it is on the phone today: isolated by coi-sw.js.
  await serve(request, "legacy");
  await openApp(page, errors);
  expect(await controller(page)).toMatch(/\/anki-pocket\/coi-sw\.js$/);
  await importDeck(page, FEATURES);
  await study(page, "Pocket Features");
  await expectCard(page, "ما هي الرئة؟");
  await mark(page);

  // This build is published while the phone studies: nothing happens to the open page,
  // and its next cards still render (its card frame now gets this build's files from
  // the server: the MathJax card is typeset with MathJax's font).
  await serve(request, "a");
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
  await page.waitForTimeout(2_000);
  expect(await stillMarked(page)).toBe(true);
  await answerWith(page, "Easy");
  await expectCard(page, /x/);
  await expect(card(page).locator("mjx-container")).toHaveCount(1);
  await expect
    .poll(() =>
      card(page)
        .locator("body")
        .evaluate(async () => {
          await document.fonts.ready;
          return [...document.fonts].some((f) => f.family.includes("MJXTEX") && f.status === "loaded");
        }),
    )
    .toBe(true);
  expect(await stillMarked(page)).toBe(true);
  await backToDecks(page);

  // The next launch gets this build (coi-sw.js only passes the network through). It
  // registers sw.js, which precaches and takes over by itself, with no reload, while
  // the user is already studying.
  await page.reload();
  await decksShown(page);
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
  await mark(page);
  await study(page, "Pocket Features");
  await expectCard(page, /x/);
  await controlledBySw(page);
  expect(await stillMarked(page)).toBe(true);
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
  await expect(page.getByRole("button", { name: BANNER })).toHaveCount(0);
  await answerWith(page, "Good");
  await expectCard(page, /./);
  expect(await stillMarked(page)).toBe(true);
  const registrations = await page.evaluate(async () =>
    (await navigator.serviceWorker.getRegistrations()).map((r) => r.active?.scriptURL ?? ""),
  );
  expect(registrations).toHaveLength(1);
  expect(registrations[0]).toMatch(/\/anki-pocket\/sw\.js$/);
  await backToDecks(page);
  await expect(page.getByRole("button", { name: BANNER })).toHaveCount(0);

  // From now on it opens offline, isolated, with both answers kept.
  await network(context, request, false);
  await page.reload();
  await decksShown(page);
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
  await expect(count(page, "Pocket Features", "new")).toHaveText(/^2 new$/);
  expect(errors).toEqual([]);
});
