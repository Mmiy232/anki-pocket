// Whether the app opens without a network: sw.js controls the page and its cache holds
// every file of its build (it answers OFFLINE_STATUS, src/sw.ts). Shown in Settings.
// License: GNU AGPL, version 3 or later.

/** How long sw.js may take to answer. */
const ANSWER_TIMEOUT_MS = 3_000;

/** True when the app is available offline; false otherwise (no sw.js, cache incomplete, no answer). */
export async function availableOffline(): Promise<boolean> {
  const controller = "serviceWorker" in navigator ? navigator.serviceWorker.controller : null;
  if (!controller || !/\/sw\.js$/.test(new URL(controller.scriptURL).pathname)) {
    return false;
  }
  const channel = new MessageChannel();
  try {
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), ANSWER_TIMEOUT_MS);
      channel.port1.onmessage = (event) => {
        clearTimeout(timer);
        resolve((event.data as { complete?: unknown } | null)?.complete === true);
      };
      controller.postMessage({ type: "OFFLINE_STATUS" }, [channel.port2]);
    });
  } finally {
    channel.port1.close();
  }
}
