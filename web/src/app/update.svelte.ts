// Updates of the app: a new version of the service worker (src/sw.ts, a new build) is
// installed in the background and waits; the app then shows the banner (UpdateBanner).
// A tap lets the new worker take over (SKIP_WAITING) and reloads once it controls the
// page. Nothing reloads while the app holds it (`hold`, for each reason: the Study
// screen is open, an import runs), and the banner hides meanwhile: a reload waits until
// no reason is left. Answers are saved one by one, but the card must not vanish
// mid-card, and a reload would stop the engine in the middle of an import. Before the
// reload the collection is closed (`beforeReload`, at most RELOAD_CLOSE_TIMEOUT_MS), so
// SQLite has written everything to the collection file.
// The legacy coi-sw.js (before sw.js) hands over to sw.js by itself: sw.js takes over
// at once, with no banner and no reload (the page already runs the build it caches).
// The browser looks for a new sw.js at each launch; an app left open looks when it
// comes back to the front and every hour.
// License: GNU AGPL, version 3 or later.

/** The part of a ServiceWorker this module uses. */
export interface UpdateWorker extends EventTarget {
  readonly scriptURL: string;
  readonly state: ServiceWorkerState;
  postMessage(message: unknown): void;
}

/** The part of a ServiceWorkerRegistration this module uses. */
export interface UpdateRegistration extends EventTarget {
  readonly installing: UpdateWorker | null;
  readonly waiting: UpdateWorker | null;
  update(): Promise<unknown>;
}

export interface UpdateEnvironment {
  /** navigator.serviceWorker: its controller and `controllerchange`. */
  container: EventTarget & { readonly controller: { readonly scriptURL: string } | null };
  reload: () => void;
  /** document: its visibilityState and `visibilitychange`. */
  visibility: EventTarget & { readonly visibilityState: string };
  /** Runs `check` every so often (an hour in the app). */
  every: (check: () => void) => void;
}

/** The message that lets a waiting sw.js take over (src/sw.ts). */
export const SKIP_WAITING = { type: "SKIP_WAITING" } as const;

const HOUR_MS = 60 * 60 * 1000;

/** How long closing the collection may take before the update's reload goes ahead anyway. */
export const RELOAD_CLOSE_TIMEOUT_MS = 3_000;

/** The legacy worker, which only added the isolation headers. */
const isLegacy = (scriptURL: string) => /\/coi-sw\.js$/.test(new URL(scriptURL).pathname);

export class Updates {
  /** A new version is ready: the banner may offer it. */
  ready = $state(false);
  #given: Partial<UpdateEnvironment>;
  #registration: UpdateRegistration | undefined;
  /** The script URL of the worker controlling the page, as last seen. */
  #controllerUrl: string | null = null;
  /** The user asked for the update: reload once the new worker controls the page. */
  #applying = false;
  /** A reload is due, waiting until nothing holds it. */
  #reloadDue = false;
  /** Why nothing may reload now ("study", "import"...). */
  #holds = new Set<string>();
  /** Something holds the app (see `hold`): no banner, no reload. */
  held = $state(false);
  /** Run before the reload (closes the collection); the reload waits for it, a while. */
  #beforeReload: (() => Promise<unknown>) | undefined;
  /** The reload has begun (the collection is closing). */
  #reloading = false;
  /** Another tab let a new version of sw.js take over this page. */
  #newVersionControls = false;

  /** `env`: the browser's by default (read when first needed). */
  constructor(env: Partial<UpdateEnvironment> = {}) {
    this.#given = env;
  }

  get #env(): UpdateEnvironment {
    const env = this.#given;
    return {
      container: env.container ?? navigator.serviceWorker,
      reload: env.reload ?? (() => location.reload()),
      visibility: env.visibility ?? document,
      every: env.every ?? ((check) => void setInterval(check, HOUR_MS)),
    };
  }

  /** Follows `registration` (sw.js's) for new versions. Call once. */
  watch(registration: UpdateRegistration): void {
    const { container, visibility, every } = this.#env;
    this.#registration = registration;
    this.#controllerUrl = container.controller?.scriptURL ?? null;
    const watchWorker = (worker: UpdateWorker | null) => worker?.addEventListener("statechange", () => this.#check());
    watchWorker(registration.installing);
    watchWorker(registration.waiting);
    registration.addEventListener("updatefound", () => {
      watchWorker(registration.installing);
      this.#check();
    });
    container.addEventListener("controllerchange", () => this.#controllerChanged());
    const lookForUpdate = () => void registration.update().catch((e: unknown) => console.warn("update check failed:", e));
    visibility.addEventListener("visibilitychange", () => {
      if (visibility.visibilityState === "visible") {
        lookForUpdate();
      }
    });
    every(lookForUpdate);
    this.#check();
  }

  /**
   * `reason` ("study": the Study screen is open; "import": an import runs) starts (true)
   * or stops holding the app: while any reason holds it, the banner hides and nothing
   * reloads.
   */
  hold(reason: string, on: boolean): void {
    if (on) {
      this.#holds.add(reason);
    } else {
      this.#holds.delete(reason);
    }
    this.held = this.#holds.size > 0;
    this.#reloadIfDue();
  }

  /** `close` runs before the update's reload (it closes the collection), for at most RELOAD_CLOSE_TIMEOUT_MS. */
  beforeReload(close: () => Promise<unknown>): void {
    this.#beforeReload = close;
  }

  /** The banner's tap: the waiting version takes over, then the page reloads. */
  applyUpdate(): void {
    const waiting = this.#registration?.waiting;
    if (waiting) {
      this.#applying = true;
      waiting.postMessage(SKIP_WAITING);
    } else {
      // The new version controls the page already (another tab let it take over).
      this.#reloadDue = true;
      this.#reloadIfDue();
    }
  }

  /** A new version waits, replacing an older sw.js (not the legacy worker, not a first install). */
  #check(): void {
    const controller = this.#env.container.controller;
    if (this.#registration?.waiting && controller && !isLegacy(controller.scriptURL)) {
      this.ready = true;
    } else if (!this.#reloadDue && !this.#newVersionControls) {
      this.ready = false;
    }
  }

  #controllerChanged(): void {
    const before = this.#controllerUrl;
    const now = this.#env.container.controller?.scriptURL ?? null;
    this.#controllerUrl = now;
    if (this.#applying) {
      this.#reloadDue = true;
      this.#reloadIfDue();
    } else if (before !== null && now !== null && before === now) {
      // The same script URL: a new version of sw.js, which this page did not ask for.
      // The page still runs the old build: offer the reload.
      this.#newVersionControls = true;
      this.ready = true;
    }
    // A different URL (coi-sw.js -> sw.js, or none -> sw.js): a handover, nothing new.
  }

  #reloadIfDue(): void {
    if (!this.#reloadDue || this.held || this.#reloading) {
      return;
    }
    this.#reloadDue = false;
    const { reload } = this.#env;
    const close = this.#beforeReload;
    if (!close) {
      reload();
      return;
    }
    this.#reloading = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const closing = new Promise((resolve) => resolve(close())).catch((e: unknown) => console.warn("could not close the collection before the update:", e));
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        console.warn("closing the collection took too long; reloading for the update anyway");
        resolve();
      }, RELOAD_CLOSE_TIMEOUT_MS);
    });
    void Promise.race([closing, late]).then(() => {
      clearTimeout(timer);
      reload();
    });
  }
}

/** The app's updates (App.svelte watches sw.js's registration in the built app). */
export const updates = new Updates();
