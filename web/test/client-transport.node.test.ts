// Node tests for client.ts edge cases that need no engine: the default engine URL
// outside a browser, a Worker transport whose messages cannot be deserialized or that
// is stopped with requests in flight, and calls that time out.
import { afterEach, describe, expect, it, vi } from "vitest";
import { call, closeEngine, EngineError, EngineTimeoutError, openEngine } from "../src/engine/client";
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

  it("stopping the engine rejects requests still in flight", async () => {
    class SilentWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      onmessageerror: ((e: MessageEvent) => void) | null = null;
      postMessage(): void {} // never answers
      terminate(): void {}
    }
    vi.stubGlobal("Worker", SilentWorker);
    const opening = openEngine({ enginePath: "http://localhost/engine/anki-wasm.js" }).catch((e) => e);
    closeEngine();
    const error = await Promise.race([opening, new Promise((resolve) => setTimeout(() => resolve("still pending"), 1000))]);
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).message).toBe("engine stopped");
  });

  it("a call past its timeout rejects and stops the engine", async () => {
    let terminated = 0;
    const transport = {
      request: (req: EngineRequest): Promise<EngineResponse> =>
        req.method === "$open"
          ? Promise.resolve({ id: req.id, ok: true, output: new Uint8Array() })
          : new Promise<EngineResponse>(() => {}), // hangs
      terminate: () => void terminated++,
    };
    await openEngine({ transport, enginePath: "http://localhost/engine/anki-wasm.js" });
    const error = await call("$mountOpfs", undefined, { timeoutMs: 50 }).catch((e) => e);
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).message).toContain("$mountOpfs did not finish within 50 ms");
    // A typed marker, so callers need not match the message text.
    expect(error).toBeInstanceOf(EngineTimeoutError);
    expect((error as EngineTimeoutError).name).toBe("EngineTimeoutError");
    expect(terminated).toBe(1);
    // The engine is gone: later calls fail at once, and openEngine() would start a new one.
    await expect(call("getDeckNames")).rejects.toThrow("engine not open");
  });

  it("a call that answers in time is not affected by its timeout", async () => {
    const transport = {
      request: async (req: EngineRequest): Promise<EngineResponse> => ({ id: req.id, ok: true, output: new Uint8Array([7]) }),
      terminate: () => {},
    };
    await openEngine({ transport, enginePath: "http://localhost/engine/anki-wasm.js" });
    expect(await call("getDeckNames", undefined, { timeoutMs: 50 })).toEqual(new Uint8Array([7]));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await call("getDeckNames")).toEqual(new Uint8Array([7])); // still open after the 50 ms
  });
});
