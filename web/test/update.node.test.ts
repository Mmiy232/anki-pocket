// Node tests for the update flow (src/app/update.svelte.ts): a new version of sw.js
// installed and waiting shows the banner; tapping it lets the new worker take over and
// reloads once it has, never while the Study screen is open. The legacy coi-sw.js hands
// over to sw.js by itself: no banner, no reload. The browser flow is in
// offline.browser.test.ts.
import { describe, expect, it, vi } from "vitest";
import { RELOAD_CLOSE_TIMEOUT_MS, Updates, type UpdateRegistration, type UpdateWorker } from "../src/app/update.svelte";

const SW = "https://example.test/anki-pocket/sw.js";
const LEGACY = "https://example.test/anki-pocket/coi-sw.js";

class FakeWorker extends EventTarget implements UpdateWorker {
  state: ServiceWorkerState = "installing";
  messages: unknown[] = [];
  constructor(readonly scriptURL: string) {
    super();
  }
  postMessage(message: unknown): void {
    this.messages.push(message);
  }
  become(state: ServiceWorkerState): void {
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }
}

class FakeRegistration extends EventTarget implements UpdateRegistration {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
  updates = 0;
  async update(): Promise<void> {
    this.updates++;
  }
}

function setUp(controllerUrl: string | null) {
  const container = new EventTarget() as EventTarget & { controller: { scriptURL: string } | null };
  container.controller = controllerUrl ? { scriptURL: controllerUrl } : null;
  const visibility = new EventTarget() as EventTarget & { visibilityState: string };
  visibility.visibilityState = "visible";
  const reload = vi.fn();
  const updates = new Updates({ container, reload, visibility, every: () => {} });
  const registration = new FakeRegistration();
  /** The page's controller becomes `url` (a new worker took over). */
  const takeOver = (url: string) => {
    container.controller = { scriptURL: url };
    container.dispatchEvent(new Event("controllerchange"));
  };
  return { container, visibility, reload, updates, registration, takeOver };
}

describe("updates (node)", () => {
  it("offers a waiting new version of sw.js and reloads once it has taken over", () => {
    const { updates, registration, reload, takeOver } = setUp(SW);
    registration.waiting = new FakeWorker(SW);
    updates.watch(registration);
    expect(updates.ready).toBe(true);
    expect(reload).not.toHaveBeenCalled();

    updates.applyUpdate();
    expect(registration.waiting.messages).toEqual([{ type: "SKIP_WAITING" }]);
    expect(reload).not.toHaveBeenCalled(); // not before the new worker controls the page
    takeOver(SW);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("notices a version found while the app is open", () => {
    const { updates, registration } = setUp(SW);
    updates.watch(registration);
    expect(updates.ready).toBe(false);
    const worker = new FakeWorker(SW);
    registration.installing = worker;
    registration.dispatchEvent(new Event("updatefound"));
    expect(updates.ready).toBe(false); // still installing (precaching)
    registration.installing = null;
    registration.waiting = worker;
    worker.become("installed");
    expect(updates.ready).toBe(true);
  });

  it("never reloads while the Study screen is open: the reload waits for it to close", () => {
    const { updates, registration, reload, takeOver } = setUp(SW);
    registration.waiting = new FakeWorker(SW);
    updates.watch(registration);
    updates.applyUpdate();
    updates.hold("study", true); // Study opened before the new worker took over
    takeOver(SW);
    expect(reload).not.toHaveBeenCalled();
    updates.hold("study", false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("holds for every reason given (Study, an import): the banner hides and the reload waits for all", () => {
    const { updates, registration, reload, takeOver } = setUp(SW);
    registration.waiting = new FakeWorker(SW);
    updates.watch(registration);
    expect(updates.held).toBe(false);
    updates.applyUpdate();
    updates.hold("import", true);
    expect(updates.held).toBe(true);
    updates.hold("study", true);
    takeOver(SW);
    updates.hold("study", false);
    expect(updates.held).toBe(true); // the import still runs
    expect(reload).not.toHaveBeenCalled();
    updates.hold("import", false);
    expect(updates.held).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("closes the collection before reloading", async () => {
    const { updates, registration, reload, takeOver } = setUp(SW);
    let closed!: () => void;
    const close = vi.fn(() => new Promise<void>((resolve) => (closed = resolve)));
    updates.beforeReload(close);
    registration.waiting = new FakeWorker(SW);
    updates.watch(registration);
    updates.applyUpdate();
    takeOver(SW);
    expect(close).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(reload).not.toHaveBeenCalled(); // not while the collection is closing
    closed();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it("reloads anyway when closing the collection fails or takes too long", async () => {
    vi.useFakeTimers();
    try {
      const failing = setUp(SW);
      failing.updates.beforeReload(() => Promise.reject(new Error("engine gone")));
      failing.updates.watch(failing.registration);
      failing.takeOver(SW);
      failing.updates.applyUpdate();
      await vi.advanceTimersByTimeAsync(0);
      expect(failing.reload).toHaveBeenCalledTimes(1);

      const stuck = setUp(SW);
      stuck.updates.beforeReload(() => new Promise<void>(() => {}));
      stuck.updates.watch(stuck.registration);
      stuck.takeOver(SW);
      stuck.updates.applyUpdate();
      await vi.advanceTimersByTimeAsync(RELOAD_CLOSE_TIMEOUT_MS - 1);
      expect(stuck.reload).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(stuck.reload).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not offer or reload for the legacy coi-sw.js handing over to sw.js", () => {
    const { updates, registration, reload, takeOver } = setUp(LEGACY);
    updates.watch(registration);
    const worker = new FakeWorker(SW);
    registration.installing = worker;
    registration.dispatchEvent(new Event("updatefound"));
    registration.installing = null;
    registration.waiting = worker;
    worker.become("installed");
    expect(updates.ready).toBe(false);
    registration.waiting = null;
    registration.active = worker;
    worker.become("activated");
    takeOver(SW);
    expect(updates.ready).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not offer the first install (the page had no service worker)", () => {
    const { updates, registration, reload, takeOver } = setUp(null);
    registration.waiting = new FakeWorker(SW);
    updates.watch(registration);
    expect(updates.ready).toBe(false);
    takeOver(SW); // clients.claim()
    expect(updates.ready).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("offers a reload when another tab let a new version take over", () => {
    const { updates, registration, reload, takeOver } = setUp(SW);
    updates.watch(registration);
    takeOver(SW); // same script URL: a new version of sw.js, not asked for here
    expect(updates.ready).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    updates.applyUpdate(); // nothing waiting any more: just reload
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("checks for a new version when the app comes back to the front", () => {
    const { updates, registration, visibility } = setUp(SW);
    updates.watch(registration);
    visibility.visibilityState = "hidden";
    visibility.dispatchEvent(new Event("visibilitychange"));
    expect(registration.updates).toBe(0);
    visibility.visibilityState = "visible";
    visibility.dispatchEvent(new Event("visibilitychange"));
    expect(registration.updates).toBe(1);
  });
});
