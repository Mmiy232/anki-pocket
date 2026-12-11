// Node tests for session.ts over fake engines and a fake Web Locks implementation:
// the lock, the open retry, the restart after an engine abort, and the importer's zip
// check. The real engine, OPFS and locks are covered by session.browser.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineRestartEvent } from "../src/engine/session";
import type { EngineRequest, EngineResponse } from "../src/engine/worker";

const ENGINE = "http://localhost/engine/anki-wasm.js";

// session.ts, client.ts and storage.ts keep module state (the lock, the engine, the
// open collection): each test gets fresh copies.
let client: typeof import("../src/engine/client");
let session: typeof import("../src/engine/session");
let importer: typeof import("../src/engine/importer");
beforeEach(async () => {
  vi.resetModules();
  client = await import("../src/engine/client");
  session = await import("../src/engine/session");
  importer = await import("../src/engine/importer");
});

type Reply = EngineResponse | "hang" | undefined;

/**
 * Fake engines: each start gets a new transport. `reply(req, engine)` (engine counts
 * from 1) may answer, fail or hang; undefined answers ok with no output.
 */
function fakeEngines(reply: (req: EngineRequest, engine: number) => Reply = () => undefined) {
  const engines: string[][] = [];
  const options = () => {
    const methods: string[] = [];
    engines.push(methods);
    const engine = engines.length;
    const hanging = new Map<number, (res: EngineResponse) => void>();
    return {
      enginePath: ENGINE,
      transport: {
        request: (req: EngineRequest): Promise<EngineResponse> => {
          methods.push(req.method);
          const r = reply(req, engine) ?? { id: req.id, ok: true as const, output: new Uint8Array() };
          return r === "hang" ? new Promise((resolve) => hanging.set(req.id, resolve)) : Promise.resolve(r);
        },
        // Like the Worker transport: requests still waiting fail with "engine stopped".
        terminate: () => {
          for (const [id, resolve] of hanging) {
            resolve(failure({ id } as EngineRequest, "engine stopped"));
          }
          hanging.clear();
        },
      },
    };
  };
  /** Engines that were actually started (got `$open`), with the methods each was called with. */
  const started = () => engines.filter((m) => m.includes("$open"));
  return { options, started };
}

function failure(req: EngineRequest, message: string): EngineResponse {
  return { id: req.id, ok: false, kind: -1, message };
}

/**
 * A fake LockManager: grants the lock (held until the callback's promise settles) or
 * reports it taken. `available` may be a function of the request number (from 1).
 */
function fakeLocks(available: boolean | ((request: number) => boolean)) {
  const requests: { name: string; ifAvailable: boolean }[] = [];
  const locks = {
    request(name: string, options: { ifAvailable: boolean }, callback: (lock: unknown) => unknown): Promise<unknown> {
      requests.push({ name, ifAvailable: options.ifAvailable });
      const free = typeof available === "function" ? available(requests.length) : available;
      return Promise.resolve(callback(free ? { name, mode: "exclusive" } : null));
    },
  };
  return { locks, requests };
}

describe("startSession (node)", () => {
  it("startSession resolves ready", async () => {
    const engines = fakeEngines();
    const { locks, requests } = fakeLocks(true);
    const state = await session.startSession({ locks, engine: engines.options, backoffMs: 1 });
    expect(state).toEqual({ kind: "ready" });
    expect(requests).toEqual([{ name: "anki-pocket-engine", ifAvailable: true }]);
    expect(engines.started()).toHaveLength(1);
    expect(engines.started()[0]).toEqual(["$open", "$mountOpfs", "openCollection", "$dirClear"]);
  });

  it("retries a busy open then succeeds", async () => {
    const engines = fakeEngines((req, engine) =>
      req.method === "openCollection" && engine <= 2 ? failure(req, "EACCES: the file is locked") : undefined,
    );
    const { locks } = fakeLocks(true);
    const retried: number[] = [];
    const state = await session.startSession({
      locks,
      engine: engines.options,
      backoffMs: 1,
      onRetry: (attempt) => retried.push(attempt),
    });
    expect(state).toEqual({ kind: "ready" });
    // 2 failures then ok: 3 attempts, each on a fresh engine.
    expect(engines.started()).toHaveLength(3);
    expect(retried).toEqual([1, 2]);
  });

  it("gives up after retries with failed", async () => {
    const engines = fakeEngines((req) =>
      req.method === "$mountOpfs" ? failure(req, "database is busy") : undefined,
    );
    const { locks } = fakeLocks(true);
    const state = await session.startSession({ locks, engine: engines.options, retries: 2, backoffMs: 1 });
    expect(state).toEqual({ kind: "failed", message: "database is busy" });
    expect(engines.started()).toHaveLength(3); // the first try and 2 retries
  });

  it("does not retry an error that is not about a busy or slow open", async () => {
    const engines = fakeEngines((req) =>
      req.method === "$mountOpfs" ? failure(req, "OPFS unavailable: NotSupportedError") : undefined,
    );
    const { locks } = fakeLocks(true);
    const state = await session.startSession({ locks, engine: engines.options, backoffMs: 1 });
    expect(state).toEqual({ kind: "failed", message: "OPFS unavailable: NotSupportedError" });
    expect(engines.started()).toHaveLength(1);
  });

  it("retries an open that timed out", async () => {
    const engines = fakeEngines((req, engine) => (req.method === "openCollection" && engine === 1 ? "hang" : undefined));
    const { locks } = fakeLocks(true);
    const state = await session.startSession({ locks, engine: engines.options, backoffMs: 1, openTimeoutMs: 30 });
    expect(state).toEqual({ kind: "ready" });
    expect(engines.started()).toHaveLength(2);
  });

  it("does not retry an engine error that only mentions a timeout", async () => {
    // Not client.ts's open timeout (an EngineTimeoutError): e.g. SQLite's busy timeout.
    const engines = fakeEngines((req) =>
      req.method === "openCollection" ? failure(req, "statement timeout exceeded") : undefined,
    );
    const { locks } = fakeLocks(true);
    const state = await session.startSession({ locks, engine: engines.options, backoffMs: 1 });
    expect(state).toEqual({ kind: "failed", message: "statement timeout exceeded" });
    expect(engines.started()).toHaveLength(1);
  });

  it("can be called again after failed and succeed", async () => {
    let broken = true;
    const engines = fakeEngines((req) =>
      broken && req.method === "openCollection" ? failure(req, "the collection file is corrupt") : undefined,
    );
    const { locks, requests } = fakeLocks(true);
    const first = await session.startSession({ locks, engine: engines.options, backoffMs: 1 });
    expect(first).toEqual({ kind: "failed", message: "the collection file is corrupt" });
    await expect(client.call("getDeckNames")).rejects.toThrow("engine not open");
    broken = false;
    expect(await session.startSession({ locks, engine: engines.options, backoffMs: 1 })).toEqual({ kind: "ready" });
    await expect(client.call("getDeckNames")).resolves.toEqual(new Uint8Array());
    expect(requests).toHaveLength(1); // the lock was kept: not asked for again
    expect(engines.started()).toHaveLength(2);
  });

  it("waits briefly for a lock that a closed page still holds", async () => {
    // iOS: the lock of a page that was just killed or reloaded lingers a moment.
    const engines = fakeEngines();
    const { locks, requests } = fakeLocks((request) => request >= 3);
    const state = await session.startSession({ locks, engine: engines.options, backoffMs: 1, lockWaitMs: 1000, lockPollMs: 5 });
    expect(state).toEqual({ kind: "ready" });
    expect(requests).toHaveLength(3);
    expect(engines.started()).toHaveLength(1);
  });

  it("gives up on the lock after lockWaitMs with other-tab", async () => {
    const engines = fakeEngines();
    const { locks, requests } = fakeLocks(false);
    const began = Date.now();
    const state = await session.startSession({ locks, engine: engines.options, lockWaitMs: 60, lockPollMs: 10 });
    expect(state).toEqual({ kind: "other-tab" });
    expect(Date.now() - began).toBeGreaterThanOrEqual(50);
    expect(requests.length).toBeGreaterThan(1);
    expect(engines.started()).toHaveLength(0);
  });

  it("second holder gets other-tab", async () => {
    const engines = fakeEngines();
    const { locks } = fakeLocks(false);
    const state = await session.startSession({ locks, engine: engines.options, backoffMs: 1, lockWaitMs: 0 });
    expect(state).toEqual({ kind: "other-tab" });
    // It never started an engine, so the collection was not opened here.
    expect(engines.started()).toHaveLength(0);
    await expect(client.call("getDeckNames")).rejects.toThrow("engine not open");
  });

  it("a second startSession does not ask for the lock again", async () => {
    const engines = fakeEngines();
    const { locks, requests } = fakeLocks(true);
    expect(await session.startSession({ locks, engine: engines.options })).toEqual({ kind: "ready" });
    expect(await session.startSession({ locks, engine: engines.options })).toEqual({ kind: "ready" });
    expect(requests).toHaveLength(1);
    expect(engines.started()).toHaveLength(1);
  });
});

describe("restartEngine (node)", () => {
  it("abort error triggers one restart and pending calls reject", async () => {
    const ABORT = "Aborted(native code called abort())";
    const engines = fakeEngines((req, engine) => {
      if (engine === 1 && req.method === "getDeckNames") {
        return "hang";
      }
      if (engine === 1 && req.method === "answerCard") {
        return failure(req, ABORT);
      }
      return undefined;
    });
    const { locks } = fakeLocks(true);
    expect(await session.startSession({ locks, engine: engines.options, backoffMs: 1 })).toEqual({ kind: "ready" });
    const events: EngineRestartEvent[] = [];
    const restarted = new Promise<void>((resolve) =>
      session.onEngineRestart((e) => {
        events.push(e);
        if (e.kind !== "restarting") {
          resolve();
        }
      }),
    );

    const pending = client.call("getDeckNames").catch((e) => e);
    // Two calls fail with the abort at once: still one restart.
    const failed = await Promise.all([
      client.call("answerCard").catch((e) => e),
      client.call("answerCard").catch((e) => e),
    ]);
    expect(failed.map((e) => e.message)).toEqual([ABORT, ABORT]);
    await restarted;

    const stopped = await pending;
    expect(stopped).toBeInstanceOf(client.EngineError);
    expect(stopped.message).toBe("engine stopped");
    expect(events.map((e) => e.kind)).toEqual(["restarting", "restarted"]);
    expect(events[0]).toMatchObject({ reason: expect.stringContaining(ABORT) });
    expect(engines.started()).toHaveLength(2);
    // The new engine answers.
    await expect(client.call("getDeckNames")).resolves.toEqual(new Uint8Array());
    expect(engines.started()[1]).toContain("getDeckNames");
  });

  it("a call that times out restarts the engine", async () => {
    const engines = fakeEngines((req, engine) => (engine === 1 && req.method === "getDeckNames" ? "hang" : undefined));
    const { locks } = fakeLocks(true);
    await session.startSession({ locks, engine: engines.options, backoffMs: 1 });
    const done = new Promise<EngineRestartEvent>((resolve) =>
      session.onEngineRestart((e) => e.kind !== "restarting" && resolve(e)),
    );
    await expect(client.call("getDeckNames", undefined, { timeoutMs: 20 })).rejects.toThrow("did not finish within");
    expect((await done).kind).toBe("restarted");
    expect(engines.started()).toHaveLength(2);
  });

  it("an engine error that only mentions a timeout does not restart the engine", async () => {
    const engines = fakeEngines((req) =>
      req.method === "answerCard" ? failure(req, "database busy timeout; query timed out") : undefined,
    );
    const { locks } = fakeLocks(true);
    await session.startSession({ locks, engine: engines.options, backoffMs: 1 });
    const events: string[] = [];
    session.onEngineRestart((e) => events.push(e.kind));
    await expect(client.call("answerCard")).rejects.toThrow("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual([]);
    expect(engines.started()).toHaveLength(1);
  });

  it("restartEngine closes the engine and opens a new one", async () => {
    const engines = fakeEngines((req, engine) => (engine === 1 && req.method === "getDeckNames" ? "hang" : undefined));
    const { locks } = fakeLocks(true);
    await session.startSession({ locks, engine: engines.options, backoffMs: 1 });
    const pending = client.call("getDeckNames").catch((e) => e);
    await session.restartEngine("test");
    expect((await pending).message).toBe("engine stopped");
    expect(engines.started()).toHaveLength(2);
    expect(engines.started()[1]).toEqual(["$open", "$mountOpfs", "openCollection", "$dirClear"]);
  });

  it("a restart that cannot reopen rejects and reports failed", async () => {
    const engines = fakeEngines((req, engine) => {
      if (engine >= 2 && req.method === "openCollection") {
        return failure(req, "the collection file is corrupt");
      }
      return undefined;
    });
    const { locks } = fakeLocks(true);
    await session.startSession({ locks, engine: engines.options, backoffMs: 1 });
    const events: string[] = [];
    session.onEngineRestart((e) => events.push(e.kind));
    await expect(session.restartEngine("test")).rejects.toThrow("the collection file is corrupt");
    expect(events).toEqual(["restarting", "failed"]);
  });

  it("restartEngine without a session rejects", async () => {
    await expect(session.restartEngine("test")).rejects.toThrow("startSession");
  });
});

describe("importPackage zip check (node)", () => {
  it("rejects a file that is not a zip with NotAnkiPackageError before copying it", async () => {
    const engines = fakeEngines();
    await client.openEngine(engines.options());
    const error = await importer
      .importPackage(new File(["just some text"], "notes.txt"), () => {})
      .catch((e) => e);
    expect(error).toBeInstanceOf(importer.NotAnkiPackageError);
    expect(error.name).toBe("NotAnkiPackageError");
    expect(error.message).toBe("This file is not an Anki deck (.apkg or .colpkg).");
    expect(engines.started()[0]).not.toContain("$fileBegin");
    expect(engines.started()[0]).not.toContain("importAnkiPackage");
  });

  it("an empty file is not an Anki deck either", async () => {
    await expect(importer.importPackage(new File([], "empty.apkg"), () => {})).rejects.toBeInstanceOf(
      importer.NotAnkiPackageError,
    );
  });
});
