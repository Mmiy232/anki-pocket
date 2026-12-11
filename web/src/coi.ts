// Makes the page cross-origin isolated on a host that cannot set COOP/COEP headers:
// registers the service worker (src/sw.ts, built to sw.js: the offline cache, which
// also adds the isolation headers) and reloads once it is active.
// License: GNU AGPL, version 3 or later.

const RELOADED = "coi-reloaded";

/**
 * How long the service worker may take to become active before we give up. It
 * precaches the whole build (the engine is most of it) before it activates.
 */
const READY_TIMEOUT_MS = 60_000;

/**
 * Registers sw.js (scope: the site's base path). Registering it again is harmless; on
 * a phone still controlled by the legacy coi-sw.js this is what moves it to sw.js.
 */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: "none" });
}

/**
 * Resolves true when the page is cross-origin isolated. If it is not and the service
 * worker can fix that, registers it and reloads (never resolves then). Reloads at most
 * once per tab session; if isolation still fails after that, or the service worker is
 * not active within `readyTimeoutMs`, it resolves false.
 */
export async function ensureIsolation(readyTimeoutMs = READY_TIMEOUT_MS): Promise<boolean> {
  if (window.crossOriginIsolated) {
    return true;
  }
  if (!("serviceWorker" in navigator) || !window.isSecureContext) {
    return false;
  }
  try {
    await registerServiceWorker();
    // `ready` never settles if the worker never activates (it has no error event).
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`sw.js not active after ${readyTimeoutMs / 1000} s`)),
          readyTimeoutMs,
        );
      }),
    ]).finally(() => clearTimeout(timer));
  } catch (e) {
    console.warn("service worker registration failed:", e);
    return false;
  }
  if (sessionStorage.getItem(RELOADED)) {
    return false; // reloaded already and still not isolated: do not loop
  }
  sessionStorage.setItem(RELOADED, "1");
  location.reload();
  return new Promise<boolean>(() => {});
}
