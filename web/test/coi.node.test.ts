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

  it("registers sw.js (the offline cache, which also isolates) and reloads once it is active", async () => {
    const reload = vi.fn();
    const register = vi.fn(async () => ({}));
    vi.stubGlobal("window", { crossOriginIsolated: false, isSecureContext: true });
    vi.stubGlobal("navigator", { serviceWorker: { register, ready: Promise.resolve({}) } });
    const stored = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    vi.stubGlobal("location", { reload });
    void ensureIsolation(1000);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(register).toHaveBeenCalledWith("/sw.js", { updateViaCache: "none" });
  });
});

