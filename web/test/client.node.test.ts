// Node tests for the engine client (Task 3). Node has no Web Workers, so the client
// runs the same EngineHandler in-process; the browser path swaps in a Worker transport.
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, closeEngine, EngineError, openEngine } from "../src/engine/client";
import { GetDeckNamesRequest, DeckNames } from "../src/engine/proto/anki/decks_pb";
import { OpenCollectionRequest } from "../src/engine/proto/anki/collection_pb";

const enginePath = pathToFileURL(fileURLToPath(new URL("../public/engine/anki-wasm.js", import.meta.url))).href;

const getDeckNamesInput = () => new GetDeckNamesRequest({ skipEmptyDefault: false, includeFiltered: true }).toBinary();

describe("engine client (node)", () => {
  beforeAll(async () => {
    await openEngine({ enginePath });
  });
  afterAll(() => closeEngine());

  it("unknown method name rejects", async () => {
    await expect(call("noSuchMethod", new Uint8Array())).rejects.toThrow("unknown method: noSuchMethod");
  });

  it("backend error rejects with message", async () => {
    // No collection is open yet.
    const error = await call("getDeckNames", getDeckNamesInput()).catch((e) => e);
    expect(error).toBeInstanceOf(EngineError);
    expect(error.message.toLowerCase()).toContain("collection");
    expect(error.kind).toBeGreaterThanOrEqual(0);
  });

  it('call("getDeckNames") returns Default', async () => {
    await call(
      "openCollection",
      new OpenCollectionRequest({
        collectionPath: "/collection.anki2",
        mediaFolderPath: "/collection.media",
        mediaDbPath: "/collection.media.db2",
      }).toBinary(),
    );
    const names = DeckNames.fromBinary(await call("getDeckNames", getDeckNamesInput()));
    expect(names.entries.map((e) => e.name)).toContain("Default");
  });

  it("openEngine is idempotent", async () => {
    await expect(openEngine({ enginePath })).resolves.toBeUndefined();
  });
});
