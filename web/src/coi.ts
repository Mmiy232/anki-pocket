// Makes the page cross-origin isolated on a host that cannot set COOP/COEP headers:
// registers public/coi-sw.js and reloads once when it takes control.
// License: GNU AGPL, version 3 or later.

const RELOADED = "coi-reloaded";

/** How long the service worker may take to become active before we give up. */
const READY_TIMEOUT_MS = 10_000;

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
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}coi-sw.js`);
    // `ready` never settles if the worker never activates (it has no error event).
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`coi-sw.js not active after ${readyTimeoutMs / 1000} s`)),
          readyTimeoutMs,
        );
      }),
    ]).finally(() => clearTimeout(timer));
  } catch (e) {
    console.warn("coi-sw registration failed:", e);
    return false;
  }
  if (sessionStorage.getItem(RELOADED)) {
    return false; // reloaded already and still not isolated: do not loop
  }
  sessionStorage.setItem(RELOADED, "1");
  location.reload();
  return new Promise<boolean>(() => {});
}
