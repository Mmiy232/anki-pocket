// Node tests for the engine Worker's own file ops (worker.ts): they only touch the
// import folder, never the collection or its media. No engine is needed: the path is
// checked before anything else, so a refused path fails the same way with or without
// one. Chromium tests (import.browser.test.ts) check the same against real OPFS.
import { describe, expect, it } from "vitest";
import { DIR_CLEAR, FILE_BEGIN, FILE_REMOVE } from "../src/engine/ops";
import { EngineHandler } from "../src/engine/worker";

const handler = new EngineHandler();
let nextId = 1;

async function run(method: string, path: string) {
  return handler.handle({ id: nextId++, method, input: new TextEncoder().encode(path) });
}

const OUTSIDE = [
  "/anki/collection.anki2",
  "/anki/collection.anki2-wal",
  "/anki/collection.media",
  "/anki/collection.media/x.jpg",
  "/anki/collection.media.db2",
  "/anki/import",
  "/anki/importx/a.apkg",
  "/anki/import/../collection.anki2",
  "/anki/import/./a.apkg",
  "/anki/import//a.apkg",
  "/anki/import/",
  "/tmp/a.apkg",
  "anki/import/a.apkg",
];

describe("worker file ops stay in /anki/import (node)", () => {
  for (const method of [FILE_BEGIN, FILE_REMOVE]) {
    for (const path of OUTSIDE) {
      it(`${method} refuses ${path}`, async () => {
        const res = await run(method, path);
        expect(res.ok).toBe(false);
        expect(res.ok === false && res.message).toContain("only files in /anki/import");
      });
    }

    it(`${method} lets /anki/import/<file> through to the file system`, async () => {
      const res = await run(method, "/anki/import/deck.apkg");
      // No engine here, so it fails later, for that reason: the path itself was fine.
      expect(res.ok === false && res.message).toContain("OPFS not mounted");
    });
  }

  for (const path of ["/anki", "/anki/collection.media", "/anki/import/sub", "/anki/import/", "/anki/import/.."]) {
    it(`${DIR_CLEAR} refuses ${path}`, async () => {
      const res = await run(DIR_CLEAR, path);
      expect(res.ok).toBe(false);
      expect(res.ok === false && res.message).toContain("only /anki/import");
    });
  }

  it(`${DIR_CLEAR} lets /anki/import through to the file system`, async () => {
    const res = await run(DIR_CLEAR, "/anki/import");
    expect(res.ok === false && res.message).toContain("OPFS not mounted");
  });
});
