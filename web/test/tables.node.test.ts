import { test, expect } from "vitest";
import { tables } from "../src/library/tables";
test("groups aligned cells and ignores a heading", () => {
  const runs = ["Title", "A", "B", "1", "2"].map((text, i) => ({
    text,
    x: i % 2 ? 0 : 100,
    y: Math.ceil(i / 2) * 15,
    size: 10,
    width: 10,
    angle: 0,
    dir: "ltr",
    eol: false,
  }));
  expect(tables(runs)).toEqual([
    [
      ["A", "B"],
      ["1", "2"],
    ],
  ]);
});
