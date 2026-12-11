// Node test for coi.ts: a service worker that never becomes ready must not leave the
// page waiting forever (it showed "starting..." for good).
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureIsolation } from "../src/coi";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ensureIsolation (node)", () => {
  it("gives up when the service worker never becomes ready", async () => {
    const reload = vi.fn();
    vi.stubGlobal("window", { crossOriginIsolated: false, isSecureContext: true });
    vi.stubGlobal("navigator", {
      serviceWorker: { register: async () => ({}), ready: new Promise(() => {}) },
    });
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("location", { reload });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await Promise.race([
      ensureIsolation(50),
      new Promise((resolve) => setTimeout(() => resolve("still waiting"), 1000)),
    ]);
    expect(result).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
