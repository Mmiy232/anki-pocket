// Unit tests for the app's number formats (src/app/format.ts).
import { describe, expect, it } from "vitest";
import { formatBytes, plural } from "../src/app/format";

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
