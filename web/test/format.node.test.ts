// Unit tests for the app's number formats (src/app/format.ts).
import { describe, expect, it } from "vitest";
import { formatBytes, formatSeconds, formatSpan, plural } from "../src/app/format";

describe("formatBytes", () => {
  it("uses powers of 1000 like iOS", () => {
    expect(formatBytes(0)).toBe("0 bytes");
    expect(formatBytes(999)).toBe("999 bytes");
    expect(formatBytes(271_041)).toBe("271 KB");
    expect(formatBytes(1_234_567)).toBe("1.2 MB");
    expect(formatBytes(1_203_590_764)).toBe("1.2 GB");
  });
});

describe("plural", () => {
  it("says one or many", () => {
    expect(plural(1, "note")).toBe("1 note");
    expect(plural(0, "note")).toBe("0 notes");
    expect(plural(20, "note")).toBe("20 notes");
  });
});

describe("formatSpan", () => {
  it("says an interval the way Anki's buttons do", () => {
    expect(formatSpan(0)).toBe("0s");
    expect(formatSpan(45)).toBe("45s");
    expect(formatSpan(600)).toBe("10m");
    expect(formatSpan(3 * 3600)).toBe("3h");
    expect(formatSpan(86_400)).toBe("1d");
    expect(formatSpan(4 * 86_400)).toBe("4d");
    expect(formatSpan(45 * 86_400)).toBe("1.5mo");
    expect(formatSpan(800 * 86_400)).toBe("2.2y");
  });
});

describe("formatSeconds", () => {
  it("says how long an answer took", () => {
    expect(formatSeconds(3.456)).toBe("3.5s");
    expect(formatSeconds(0)).toBe("0s");
    expect(formatSeconds(90)).toBe("1.5m");
  });
});
