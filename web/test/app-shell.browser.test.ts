// Browser tests for the app shell (Phase 2a Task 3): index.html is the app, the spike
// stays at spike.html. Run: npx playwright test app-shell
// The dev server sets COOP/COEP, so the page is isolated and the real engine starts.
import { expect, test, type Page } from "@playwright/test";

test.fixme(
  ({ browserName }) => browserName === "webkit" && process.platform === "win32",
  "Windows WebKit has no usable OPFS sync access handles (see storage.browser.test.ts)",
);

/** Opens the app and waits until the engine is up and the Decks tab shows. */
async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible({ timeout: 60_000 });
}

/** The background colour of <body>, as the browser computes it. */
function bodyBackground(page: Page): Promise<string> {
  return page.evaluate(() => getComputedStyle(document.body).backgroundColor);
}

test("app loads with tab bar and Decks title", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openApp(page);
  const tabs = page.getByRole("tablist", { name: "Tabs" });
  await expect(tabs).toBeVisible();
  await expect(tabs.getByRole("tab")).toHaveText(["Decks", "Browse", "Add", "Stats", "Settings"]);
  await expect(tabs.getByRole("tab", { name: "Decks" })).toHaveAttribute("aria-selected", "true");
  // Touch targets: every tab is at least 44 px tall.
  for (const box of await tabs.getByRole("tab").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) {
    expect(box).toBeGreaterThanOrEqual(44);
  }
  expect(await page.title()).toBe("Anki Pocket");
  const viewport = await page.locator('meta[name="viewport"]').getAttribute("content");
  expect(viewport).toContain("viewport-fit=cover");
  expect(errors).toEqual([]);
});

test("tabs switch screens", async ({ page }) => {
  await openApp(page);
  const tabs = page.getByRole("tablist", { name: "Tabs" });
  for (const name of ["Browse", "Add", "Stats"]) {
    await tabs.getByRole("tab", { name }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(page.getByRole("tabpanel", { name }).getByText(name === "Browse" ? "Search" : name === "Add" ? "Manage decks" : "Today", {exact:true})).toBeVisible();
    await expect(tabs.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
    // Only the selected tab's screen is shown.
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  }

  await tabs.getByRole("tab", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.getByText("Version")).toBeVisible();
  await expect(page.getByTestId("storage")).toHaveText(/\d.* of \d/); // "1.2 MB of 2.1 GB"
  // The dev server has no service worker: not available offline.
  await expect(page.getByTestId("offline")).toHaveText("No");
  const source = page.getByRole("link", { name: "Source code (AGPL-3.0)" });
  await expect(source).toBeVisible();
  await expect(source).toHaveAttribute("href", "https://github.com/Mmiy232/anki-pocket");

  await tabs.getByRole("tab", { name: "Decks" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible();
});

test("push and pop slide a screen", async ({ page }) => {
  await openApp(page);
  // Push a screen the way Task 4 will (nav.push), and see whether it slides in.
  const animated = await page.evaluate(async () => {
    window.__pocket!.nav.push({ name: "placeholder", props: { title: "Detail" } });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const top = document.querySelector('[data-screen="placeholder"]');
    return top ? top.getAnimations().length : -1;
  });
  expect(animated).toBeGreaterThan(0);
  await expect(page.getByRole("heading", { level: 1, name: "Detail" })).toBeVisible();
  expect(await page.evaluate(() => window.__pocket!.nav.current)).toEqual({ name: "placeholder", props: { title: "Detail" } });
  // It ends in place, covering the Decks screen (which stays mounted underneath).
  await expect.poll(() => page.locator('[data-screen="placeholder"]').evaluate((el) => el.getBoundingClientRect().x)).toBe(0);
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeHidden();

  // Back (labelled with the screen below, as on iOS) pops it.
  await page.getByRole("button", { name: "Decks" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible();
  await expect(page.locator('[data-screen="placeholder"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__pocket!.nav.current)).toEqual({ name: "decks" });

  // Tapping the selected tab again goes back to its first screen, as on iOS.
  await page.evaluate(() => {
    window.__pocket!.nav.push({ name: "placeholder", props: { title: "One" } });
    window.__pocket!.nav.push({ name: "placeholder", props: { title: "Two" } });
  });
  await expect(page.getByRole("heading", { level: 1, name: "Two" })).toBeVisible();
  await page.getByRole("tablist", { name: "Tabs" }).getByRole("tab", { name: "Decks" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible();
  await expect(page.locator('[data-screen="placeholder"]')).toHaveCount(0);
});

test("dark mode follows the system", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openApp(page);
  expect(await bodyBackground(page)).toBe("rgb(242, 242, 247)");
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await bodyBackground(page)).toBe("rgb(0, 0, 0)");
  // The data-theme override (the Settings theme choice) beats the system setting.
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  expect(await bodyBackground(page)).toBe("rgb(242, 242, 247)");
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  expect(await bodyBackground(page)).toBe("rgb(0, 0, 0)");
});

test("manifest is linked and valid JSON", async ({ page }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBeTruthy();
  const manifestUrl = new URL(href!, page.url()).href;
  const res = await page.request.get(manifestUrl);
  expect(res.ok()).toBe(true);
  const manifest = JSON.parse(await res.text());
  expect(manifest.name).toBe("Anki Pocket");
  expect(manifest.display).toBe("standalone");
  expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
  expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  for (const icon of manifest.icons as { src: string; type: string }[]) {
    const png = await page.request.get(new URL(icon.src, manifestUrl).href);
    expect(png.ok(), icon.src).toBe(true);
    expect((await png.body()).subarray(1, 4).toString()).toBe("PNG");
  }
  // iOS takes its Home Screen icon and standalone mode from these, not the manifest.
  const touchIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  expect((await page.request.get(new URL(touchIcon!, page.url()).href)).ok()).toBe(true);
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveCount(1);
});

test("a second tab shows the other-tab screen and takes over when the first closes", async ({ context }) => {
  const first = await context.newPage();
  await openApp(first);
  const second = await context.newPage();
  await second.goto("/");
  await expect(second.getByRole("heading", { name: "Anki Pocket is open in another tab" })).toBeVisible({ timeout: 30_000 });
  await expect(second.getByRole("tablist")).toHaveCount(0);
  await first.close();
  // It checks again every 2 s by itself.
  await expect(second.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible({ timeout: 30_000 });
});

test("the other-tab screen offers Try again after it stops checking", async ({ context }) => {
  const first = await context.newPage();
  await openApp(first);
  const second = await context.newPage();
  await second.goto("/");
  await expect(second.getByRole("heading", { name: "Anki Pocket is open in another tab" })).toBeVisible({ timeout: 30_000 });
  const again = second.getByRole("button", { name: "Try again" });
  await expect(again).toBeVisible({ timeout: 30_000 });
  await first.close();
  await again.click();
  await expect(second.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible({ timeout: 30_000 });
});

test("an engine restart shows a Restarting toast", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => void window.__pocket!.restartEngine("test"));
  await expect(page.getByRole("status").filter({ hasText: "Restarting…" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Restarting…" })).toBeHidden({ timeout: 60_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible();
});

test("a slow open says it is still opening", async ({ page }) => {
  // The engine takes its time to open the collection (dev hook: client.ts injectedDelay).
  await page.addInitScript(() => {
    (window as unknown as { __pocketDelays: Record<string, number> }).__pocketDelays = { openCollection: 14_000 };
  });
  await page.goto("/");
  await expect(page.getByText("Opening your collection…")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Still opening…")).toBeHidden();
  // After about 10 s the screen says it is still working on it.
  await expect(page.getByText("Still opening…")).toBeVisible({ timeout: 13_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible({ timeout: 60_000 });
});
