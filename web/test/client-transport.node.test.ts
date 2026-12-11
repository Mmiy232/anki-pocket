// Node tests for client.ts edge cases that need no engine: the default engine URL
// outside a browser, and a Worker transport whose messages cannot be deserialized.
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeEngine, EngineError, openEngine } from "../src/engine/client";
import type { EngineRequest, EngineResponse } from "../src/engine/worker";

afterEach(() => {
  closeEngine();
  vi.unstubAllGlobals();
});

describe("engine client edge cases (node)", () => {
  it("default enginePath outside a browser rejects with EngineError, not a TypeError", async () => {
    const seen: EngineRequest[] = [];
    const transport = {
      request: async (req: EngineRequest): Promise<EngineResponse> => {
        seen.push(req);
        return { id: req.id, ok: true, output: new Uint8Array() };
      },
      terminate: () => {},
    };
    // Node has no `location`, so there is no base URL for the default path.
    const error = await openEngine({ transport }).catch((e) => e);
    expect(error).toBeInstanceOf(EngineError);
    expect(error.message).toContain("enginePath");
    expect(seen).toHaveLength(0);
  });

  it("worker transport rejects pending requests on messageerror", async () => {
    class FakeWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      onmessageerror: ((e: MessageEvent) => void) | null = null;
      postMessage(): void {
        // The reply cannot be deserialized on this side.
        queueMicrotask(() => this.onmessageerror?.(new MessageEvent("messageerror")));
      }
      terminate(): void {}
    }
    vi.stubGlobal("Worker", FakeWorker);
    const error = await Promise.race([
      openEngine({ enginePath: "http://localhost/engine/anki-wasm.js" }).catch((e) => e),
      new Promise((resolve) => setTimeout(() => resolve("still pending"), 1000)),
    ]);
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).message).toContain("message");
  });
});
