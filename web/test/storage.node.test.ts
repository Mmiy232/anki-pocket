// Node tests for storage.ts over a fake engine transport: open timeouts. The real engine and OPFS are covered by storage/import.browser.test.ts.
import { afterEach, describe, expect, it } from "vitest";
import { closeEngine, EngineError, openEngine } from "../src/engine/client";
import { openCollection } from "../src/engine/storage";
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
