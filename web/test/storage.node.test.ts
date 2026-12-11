// Node tests for storage.ts (and its hand-off with importer.ts) over a fake engine
// transport: open timeouts, closeCollection failures, and the import folder clean-up
// on open. The real engine and OPFS are covered by storage/import.browser.test.ts.
import { afterEach, describe, expect, it } from "vitest";
import { closeEngine, EngineError, openEngine } from "../src/engine/client";
import { importPackage } from "../src/engine/importer";
import { closeCollection, openCollection } from "../src/engine/storage";
import type { EngineRequest, EngineResponse } from "../src/engine/worker";

const ENGINE = "http://localhost/engine/anki-wasm.js";

afterEach(() => {
  closeEngine();
});

type Reply = EngineResponse | "hang" | Promise<EngineResponse>;

/** A fake engine: records every method called; `reply` may answer, fail or hang. */
function fakeEngine(reply: (req: EngineRequest) => Reply | undefined = () => undefined) {
  const methods: string[] = [];
  let terminated = 0;
  const transport = {
    request: (req: EngineRequest): Promise<EngineResponse> => {
      methods.push(req.method);
      const r = reply(req) ?? { id: req.id, ok: true as const, output: new Uint8Array() };
      return r === "hang" ? new Promise(() => {}) : Promise.resolve(r);
    },
    terminate: () => void terminated++,
  };
  return { transport, methods, terminated: () => terminated };
}

function failure(req: EngineRequest, kind: number, message: string): EngineResponse {
  return { id: req.id, ok: false, kind, message };
}

describe("openCollection timeouts (node)", () => {
  for (const step of ["$mountOpfs", "openCollection"]) {
    it(`stops the engine and rejects when ${step} hangs`, async () => {
      const engine = fakeEngine((req) => (req.method === step ? "hang" : undefined));
      await openEngine({ transport: engine.transport, enginePath: ENGINE });
      const error = await openCollection({ timeoutMs: 50 }).catch((e) => e);
      expect(error).toBeInstanceOf(EngineError);
      expect((error as EngineError).message).toContain(`${step} did not finish within 50 ms`);
      expect(engine.terminated()).toBe(1);
    });
  }
});

describe("closeCollection (node)", () => {
  it("a close the engine never ran leaves the collection open", async () => {
    const engine = fakeEngine((req) =>
      req.method === "closeCollection" ? failure(req, -1, "engine worker failed") : undefined,
    );
    await openEngine({ transport: engine.transport, enginePath: ENGINE });
    await openCollection();
    await expect(closeCollection()).rejects.toThrow("engine worker failed");
    await openCollection();
    // Still open: no second openCollection RPC (rslib would refuse it).
    expect(engine.methods.filter((m) => m === "openCollection")).toHaveLength(1);
  });

  it("a close that finds no open collection lets the next open open it", async () => {
    const engine = fakeEngine((req) =>
      req.method === "closeCollection" ? failure(req, 0, "CollectionNotOpen") : undefined,
    );
    await openEngine({ transport: engine.transport, enginePath: ENGINE });
    await openCollection();
    await expect(closeCollection()).rejects.toThrow("CollectionNotOpen");
    await openCollection();
    expect(engine.methods.filter((m) => m === "openCollection")).toHaveLength(2);
  });

  it("waits for an open in progress before closing", async () => {
    let finishOpen: (() => void) | undefined;
    const engine = fakeEngine((req) =>
      req.method === "openCollection"
        ? new Promise((resolve) => (finishOpen = () => resolve({ id: req.id, ok: true, output: new Uint8Array() })))
        : undefined,
    );
    await openEngine({ transport: engine.transport, enginePath: ENGINE });
    const opening = openCollection();
    await new Promise((resolve) => setTimeout(resolve, 10));
    const closing = closeCollection();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(engine.methods).not.toContain("closeCollection");
    finishOpen!();
    await opening;
    await closing;
    expect(engine.methods.indexOf("closeCollection")).toBeGreaterThan(engine.methods.indexOf("openCollection"));
  });
});

describe("import folder clean-up on open (node)", () => {
  it("clears /anki/import on open when no import is queued", async () => {
    const engine = fakeEngine();
    await openEngine({ transport: engine.transport, enginePath: ENGINE });
    await openCollection();
    expect(engine.methods).toContain("$dirClear");
  });

  it("leaves /anki/import alone while an import is running", async () => {
    let releaseWrite: (() => void) | undefined;
    const engine = fakeEngine((req) =>
      req.method === "$fileWrite"
        ? new Promise((resolve) => (releaseWrite = () => resolve({ id: req.id, ok: true, output: new Uint8Array() })))
        : undefined,
    );
    await openEngine({ transport: engine.transport, enginePath: ENGINE });
    await openCollection();
    // 1000 bytes that start like a zip (importPackage refuses anything else).
    const bytes = new Uint8Array(1000);
    bytes.set([0x50, 0x4b, 0x03, 0x04]);
    const importing = importPackage(new File([bytes], "deck.apkg"), () => {});
    while (!releaseWrite) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    // Mid-copy, the collection is closed and opened again (another tab of the app, say).
    const before = engine.methods.length;
    await closeCollection();
    await openCollection();
    expect(engine.methods.slice(before)).toEqual(["closeCollection", "$mountOpfs", "openCollection"]);
    releaseWrite();
    await importing;
    // With the import done, the next open clears the folder again.
    await closeCollection();
    await openCollection();
    expect(engine.methods.at(-1)).toBe("$dirClear");
  });
});
