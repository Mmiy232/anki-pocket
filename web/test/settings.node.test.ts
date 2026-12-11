// Node tests for the app's local settings (src/app/settings.svelte.ts): what localStorage
// holds is checked field by field; anything odd falls back to the default.
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, FONT_SCALES, parseSettings, Settings } from "../src/app/settings.svelte";

/** A localStorage stand-in. */
function memoryStorage(initial: Record<string, string> = {}): Storage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    get length() {
      return Object.keys(data).length;
    },
    clear: () => Object.keys(data).forEach((k) => delete data[k]),
    getItem: (k) => data[k] ?? null,
    key: (i) => Object.keys(data)[i] ?? null,
    removeItem: (k) => void delete data[k],
    setItem: (k, v) => void (data[k] = String(v)),
  };
}

describe("parseSettings", () => {
  it("gives the defaults for nothing stored or something unreadable", () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings("not json")).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings("[1]")).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toEqual({ tapZones: false, fontScale: 1, theme: "auto", showIntervals: true });
  });

  it("keeps each valid field and drops each wrong one", () => {
    expect(parseSettings(JSON.stringify({ tapZones: true, fontScale: 1.25, theme: "dark", showIntervals: false }))).toEqual({
      tapZones: true,
      fontScale: 1.25,
      theme: "dark",
      showIntervals: false,
    });
    expect(parseSettings(JSON.stringify({ tapZones: "yes", fontScale: 7, theme: "blue", showIntervals: 0 }))).toEqual(
      DEFAULT_SETTINGS,
    );
    expect(parseSettings(JSON.stringify({ theme: "light" }))).toEqual({ ...DEFAULT_SETTINGS, theme: "light" });
  });

  it("offers text sizes around 100%", () => {
    expect(FONT_SCALES).toContain(1);
    expect([...FONT_SCALES].sort((a, b) => a - b)).toEqual([...FONT_SCALES]);
  });
});

describe("Settings", () => {
  it("reads what is stored and stores each change", () => {
    const storage = memoryStorage({ "anki-pocket.settings": JSON.stringify({ tapZones: true }) });
    const settings = new Settings(storage);
    expect(settings.tapZones).toBe(true);
    settings.fontScale = 1.5;
    settings.theme = "dark";
    expect(JSON.parse(storage.data["anki-pocket.settings"])).toEqual({
      tapZones: true,
      fontScale: 1.5,
      theme: "dark",
      showIntervals: true,
    });
    expect(new Settings(storage).theme).toBe("dark");
  });

  it("works without storage (it may be refused)", () => {
    const refusing = memoryStorage();
    refusing.getItem = () => {
      throw new Error("SecurityError");
    };
    refusing.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    const settings = new Settings(refusing);
    expect(settings.showIntervals).toBe(true);
    settings.showIntervals = false;
    expect(settings.showIntervals).toBe(false);
  });

  it("ignores a text size that is not offered", () => {
    const settings = new Settings(memoryStorage());
    settings.fontScale = 9;
    expect(settings.fontScale).toBe(1);
  });
});
