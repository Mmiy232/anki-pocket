// Node tests for asking for persistent storage (src/app/persist.ts): once per launch,
// not when the browser keeps the storage already, and a failure changes nothing.
import { describe, expect, it, vi } from "vitest";
import { persistAsker } from "../src/app/persist";

function fakeStorage(persisted: boolean) {
  return { persisted: vi.fn(async () => persisted), persist: vi.fn(async () => true) };
}

describe("persistent storage (node)", () => {
  it("asks once, however often it is called", async () => {
    const storage = fakeStorage(false);
    const ask = persistAsker(() => storage);
    await ask();
    await ask();
    expect(storage.persist).toHaveBeenCalledTimes(1);
  });

  it("does not ask when the storage is persistent already", async () => {
    const storage = fakeStorage(true);
    await persistAsker(() => storage)();
    expect(storage.persist).not.toHaveBeenCalled();
  });

  it("a refusal or a missing API changes nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = { persisted: async () => false, persist: async () => Promise.reject(new Error("no")) };
    await expect(persistAsker(() => failing)()).resolves.toBeUndefined();
    await expect(persistAsker(() => undefined)()).resolves.toBeUndefined();
    warn.mockRestore();
  });
});
