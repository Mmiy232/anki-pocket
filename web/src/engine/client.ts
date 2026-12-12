// Main-thread client of the engine: `openEngine()` once, then `call(method, bytes)`.
// License: GNU AGPL, version 3 or later.

import { BackendInit } from "./proto/anki/backend_pb";
import type { EngineRequest, EngineResponse } from "./worker";

/** An error returned by the engine. `kind` is `BackendError.kind`, or -1 if it is not from the backend. */
export class EngineError extends Error {
  kind: number;
  constructor(kind: number, message: string) {
    super(message);
    this.name = "EngineError";
    this.kind = kind;
  }
}

/**
 * A call that did not finish within its `timeoutMs`; the engine was stopped. Callers
 * test for it with `instanceof`, not by the message (engine errors can mention timeouts).
 */
export class EngineTimeoutError extends EngineError {
  constructor(method: string, timeoutMs: number) {
    super(-1, `${method} did not finish within ${timeoutMs} ms; the engine was stopped`);
    this.name = "EngineTimeoutError";
  }
}

/** Carries requests to an EngineHandler (a Web Worker in the browser) and brings responses back. */
export interface Transport {
  request(req: EngineRequest): Promise<EngineResponse>;
  terminate(): void;
}

class WorkerTransport implements Transport {
  private worker: Worker;
  private pending = new Map<number, (res: EngineResponse) => void>();

  constructor() {
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (e: MessageEvent<EngineResponse>) => {
      this.pending.get(e.data.id)?.(e.data);
      this.pending.delete(e.data.id);
    };
    this.worker.onerror = (e) => this.failAll(e.message || "engine worker failed");
    // A reply that cannot be deserialized has no readable id, so every pending request fails.
    this.worker.onmessageerror = () => this.failAll("engine worker message could not be deserialized");
  }

  private failAll(message: string): void {
    for (const [id, resolve] of this.pending) {
      resolve({ id, ok: false, kind: -1, message });
    }
    this.pending.clear();
  }

  request(req: EngineRequest): Promise<EngineResponse> {
    return new Promise((resolve) => {
      this.pending.set(req.id, resolve);
      this.worker.postMessage(req);
    });
  }

  /** Stops the Worker; requests still waiting for it fail with "engine stopped". */
  terminate(): void {
    this.worker.terminate();
    this.failAll("engine stopped");
  }
}

/** Runs the handler in this thread. For environments without Web Workers (Node tests). */
async function inProcessTransport(): Promise<Transport> {
  const { EngineHandler } = await import("./worker");
  const handler = new EngineHandler();
  return { request: (req) => handler.handle(req), terminate: () => {} };
}

export interface OpenOptions {
  /** Where to run the engine. Default: a Web Worker, or in-process if there are no Workers. */
  transport?: Transport;
  /** URL of the engine glue. Default: `<base>engine/anki-wasm.js` */
  enginePath?: string;
}

let transport: Transport | undefined;
let opened: Promise<void> | undefined;
let nextId = 1;

/** Starts the engine (once; later calls return the same promise) and opens the backend. */
export function openEngine(options: OpenOptions = {}): Promise<void> {
  opened ??= start(options).catch((e) => {
    closeEngine();
    throw e;
  });
  return opened;
}

async function start(options: OpenOptions): Promise<void> {
  const enginePath = options.enginePath ?? defaultEnginePath();
  transport =
    options.transport ?? (typeof Worker === "undefined" ? await inProcessTransport() : new WorkerTransport());
  const init = new BackendInit({ preferredLangs: ["en"] });
  await send({ id: nextId++, method: "$open", input: init.toBinary(), enginePath });
}

/** `<base>engine/anki-wasm.js` next to the page; outside a browser there is no page, so callers must pass `enginePath`. */
function defaultEnginePath(): string {
  const page = globalThis.location?.href;
  if (!page) {
    throw new EngineError(-1, "enginePath is required outside a browser");
  }
  return new URL(`${import.meta.env.BASE_URL}engine/anki-wasm.js`, page).href;
}

/** Stops the engine. A later `openEngine()` starts a fresh one. */
export function closeEngine(): void {
  transport?.terminate();
  transport = undefined;
  opened = undefined;
}

export interface CallOptions {
  /**
   * Give up after this many milliseconds: the call rejects with EngineError and the
   * engine is stopped (closeEngine), because a call that never returns leaves the
   * engine Worker blocked for good. Default: no limit.
   */
  timeoutMs?: number;
}

/**
 * Calls a backend method by the name Anki's pages use (`getDeckNames`, `openCollection`, ...).
 * `input` is the encoded request message; the result is the encoded response message.
 */
export async function call(
  method: string,
  input: Uint8Array = new Uint8Array(),
  options: CallOptions = {},
): Promise<Uint8Array> {
  try {
    const injected = import.meta.env.DEV ? injectedFailure(method) : undefined;
    if (injected && !injected.afterEngine) {
      throw injectedError(method, injected);
    }
    if (import.meta.env.DEV) {
      await injectedDelay(method);
    }
    const output = await send({ id: nextId++, method, input }, options.timeoutMs);
    if (injected) {
      throw injectedError(method, injected);
    }
    return output;
  } catch (e) {
    if (e instanceof EngineError) {
      for (const listener of callErrorListeners) {
        try {
          listener(e, method);
        } catch (failure) {
          console.error("call error listener failed:", failure);
        }
      }
    }
    throw e;
  }
}

export interface InjectedFailure {
  /** Let the call reach the engine (and do its work) first, then fail. */
  afterEngine?: boolean;
  /** Fail as client.ts's own timeout does: EngineTimeoutError, and the engine is stopped. */
  timeout?: boolean;
}

/** Failures injected by tests (failNextCall), by method. */
const injectedFailures = new Map<string, InjectedFailure & { message: string }>();

/**
 * Test hook, on the dev server only (window.__pocket): the next `call` of `method`
 * fails with an EngineError saying `message`, as the engine would; by default without
 * reaching the engine (see InjectedFailure for the other cases).
 */
export function failNextCall(method: string, message: string, options: InjectedFailure = {}): void {
  if (!import.meta.env.DEV) {
    throw new Error("failNextCall is a test hook of the dev server");
  }
  injectedFailures.set(method, { ...options, message });
}

/** Delays injected by tests (delayNextCall), in ms, by method. */
const injectedDelays = new Map<string, number>();

/**
 * Test hook, on the dev server only (window.__pocket): the next `call` of `method`
 * waits `ms` before it is sent to the engine (an engine that takes its time).
 */
export function delayNextCall(method: string, ms: number): void {
  if (!import.meta.env.DEV) {
    throw new Error("delayNextCall is a test hook of the dev server");
  }
  injectedDelays.set(method, ms);
}

/**
 * Delays a test set before the app started (Playwright's addInitScript), for calls made
 * at start-up: `window.__pocketDelays = { openCollection: 14000 }`, each used once.
 */
function startupDelay(method: string): number | undefined {
  const delays = (globalThis as { __pocketDelays?: Record<string, number> }).__pocketDelays;
  const ms = delays?.[method];
  if (delays && ms !== undefined) {
    delete delays[method];
  }
  return ms;
}

function injectedDelay(method: string): Promise<void> | undefined {
  const ms = injectedDelays.get(method) ?? startupDelay(method);
  if (ms === undefined) {
    return undefined;
  }
  injectedDelays.delete(method);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function injectedFailure(method: string): (InjectedFailure & { message: string }) | undefined {
  const failure = injectedFailures.get(method);
  injectedFailures.delete(method);
  return failure;
}

function injectedError(method: string, failure: InjectedFailure & { message: string }): EngineError {
  if (failure.timeout) {
    closeEngine();
    return new EngineTimeoutError(method, 0);
  }
  return new EngineError(0, failure.message);
}

/** Gets every EngineError a `call` rejects with (session.ts restarts an aborted engine from it). */
export type CallErrorListener = (error: EngineError, method: string) => void;
const callErrorListeners = new Set<CallErrorListener>();

/** Adds a listener for failed calls; returns a function that removes it. */
export function onCallError(listener: CallErrorListener): () => void {
  callErrorListeners.add(listener);
  return () => callErrorListeners.delete(listener);
}

async function send(req: EngineRequest, timeoutMs?: number): Promise<Uint8Array> {
  const t = transport;
  if (!t) {
    throw new EngineError(-1, "engine not open");
  }
  const res = await (timeoutMs === undefined ? t.request(req) : requestWithTimeout(t, req, timeoutMs));
  if (!res.ok) {
    throw new EngineError(res.kind, res.message);
  }
  return res.output;
}

/** `t.request(req)`, or after `timeoutMs` an EngineError, and the engine stopped. */
function requestWithTimeout(t: Transport, req: EngineRequest, timeoutMs: number): Promise<EngineResponse> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new EngineTimeoutError(req.method, timeoutMs));
      if (transport === t) {
        closeEngine();
      }
    }, timeoutMs);
    t.request(req).then(
      (res) => {
        clearTimeout(timer);
        resolve(res);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
