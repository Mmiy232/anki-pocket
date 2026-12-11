// The engine session: which tab owns the engine, opening it (with retry), and the one
// way to restart it. The app calls `startSession()` once at start-up.
// License: GNU AGPL, version 3 or later.
//
// - Ownership: one tab at a time may open the collection (two engines writing one
//   SQLite file on OPFS would fight over its handles). The owner holds the Web Lock
//   LOCK_NAME for the page's life; a tab that cannot get it gets "other-tab" and never
//   starts an engine. The lock of a page iOS just killed or reloaded can linger for a
//   moment, so a taken lock is asked for again for a short while (lockWaitMs) first.
// - Retry: after iOS kills or reloads the app, the old engine Worker can hold the
//   collection's OPFS handles for a moment, and opening fails (locked, busy, EACCES)
//   or hangs (the open timeout). Such failures are retried on a fresh engine.
// - Restart: with a fixed thread pool, running out of threads aborts the engine
//   ("Aborted(...)") and it stays aborted. A call failing that way, or with client.ts's
//   timeout (an EngineTimeoutError: the engine was stopped), restarts it once, through
//   `restartEngine`.

import { closeEngine, EngineError, EngineTimeoutError, onCallError, openEngine, type OpenOptions } from "./client";
import { openCollection } from "./storage";

export { NotAnkiPackageError } from "./importer";

export const LOCK_NAME = "anki-pocket-engine";
const DEFAULT_RETRIES = 5;
const DEFAULT_BACKOFF_MS = 300;
const DEFAULT_LOCK_WAIT_MS = 1500;
const DEFAULT_LOCK_POLL_MS = 250;

export type SessionState = { kind: "ready" } | { kind: "other-tab" } | { kind: "failed"; message: string };

/** What `onEngineRestart` listeners get: a restart began, and then how it ended. */
export type EngineRestartEvent =
  | { kind: "restarting"; reason: string }
  | { kind: "restarted"; reason: string }
  | { kind: "failed"; reason: string; message: string };

/** The part of the Web Locks API (`navigator.locks`) the session uses. */
export interface LockRequester {
  request(
    name: string,
    options: { ifAvailable: boolean },
    callback: (lock: unknown) => Promise<void> | undefined,
  ): Promise<unknown>;
}

export interface SessionOptions {
  /** Web Lock that marks the owner tab. Default LOCK_NAME. */
  lockName?: string;
  /** How long a taken lock is asked for again before "other-tab" (a closed page's lock lingers). Default 1500 ms. */
  lockWaitMs?: number;
  /** Wait between those asks. Default 250 ms. */
  lockPollMs?: number;
  /** Retries of an open that failed because the files were busy or it timed out. Default 5. */
  retries?: number;
  /** Wait before the first retry; it doubles for each next one. Default 300 ms. */
  backoffMs?: number;
  /** Limit for each open step (see storage.ts OPEN_TIMEOUT_MS). Default: storage's. */
  openTimeoutMs?: number;
  /** Called before each retry with its number (from 1) and the error that caused it. */
  onRetry?: (attempt: number, error: EngineError) => void;
  /** Tests: the Web Locks API. Default `navigator.locks`. */
  locks?: LockRequester;
  /** Tests: options for each engine start (a fresh transport each time). Default: a Web Worker. */
  engine?: () => OpenOptions;
}

type Settings = Required<Pick<SessionOptions, "lockName" | "retries" | "backoffMs">> &
  Omit<SessionOptions, "lockName" | "retries" | "backoffMs">;

/** Set once this tab owns the engine (holds the lock): the options to (re)open it with. */
let settings: Settings | undefined;
/** startSession() in progress. */
let starting: Promise<SessionState> | undefined;
/** Open with retry in progress (from startSession or restartEngine). */
let opening: Promise<SessionState> | undefined;
/** restartEngine() in progress. */
let restarting: Promise<void> | undefined;
/** False after an automatic restart failed, until an open succeeds: no restart loops. */
let autoRestart = true;
const restartListeners = new Set<(event: EngineRestartEvent) => void>();

/**
 * Takes the engine for this tab and opens the collection. Resolves (never rejects):
 * "ready" when the collection is open; "other-tab" when another tab of the app owns the
 * engine (nothing was started here; call again later to try to take over); "failed"
 * with the error when it cannot be opened (call again to try again).
 */
export function startSession(options: SessionOptions = {}): Promise<SessionState> {
  starting ??= start(options).finally(() => {
    starting = undefined;
  });
  return starting;
}

async function start(options: SessionOptions): Promise<SessionState> {
  if (!settings) {
    const name = options.lockName ?? LOCK_NAME;
    try {
      const wait = { waitMs: options.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS, pollMs: options.lockPollMs ?? DEFAULT_LOCK_POLL_MS };
      if (!(await takeLockWithin(options.locks ?? defaultLocks(), name, wait))) {
        return { kind: "other-tab" };
      }
    } catch (e) {
      return { kind: "failed", message: `could not take the engine lock: ${messageOf(e)}` };
    }
  }
  settings = {
    ...options,
    lockName: options.lockName ?? LOCK_NAME,
    retries: options.retries ?? DEFAULT_RETRIES,
    backoffMs: options.backoffMs ?? DEFAULT_BACKOFF_MS,
  };
  // A restart in progress opens the engine already: wait for it, then make sure.
  await restarting?.catch(() => {});
  return openWithRetry(settings);
}

/**
 * Restarts the engine: stops it (calls still waiting reject with "engine stopped"),
 * then opens a new one and the collection, with the same retry as startSession.
 * Rejects if it cannot open them. Calls made meanwhile join the restart in progress.
 */
export function restartEngine(reason: string): Promise<void> {
  const s = settings;
  if (!s) {
    return Promise.reject(new Error("no engine session here: call startSession() first"));
  }
  restarting ??= restart(s, reason).finally(() => {
    restarting = undefined;
  });
  return restarting;
}

async function restart(s: Settings, reason: string): Promise<void> {
  emit({ kind: "restarting", reason });
  // An open in progress would be cut off half-way: let it end first.
  await opening;
  closeEngine();
  const state = await openWithRetry(s);
  if (state.kind !== "ready") {
    const message = state.kind === "failed" ? state.message : state.kind;
    autoRestart = false;
    emit({ kind: "failed", reason, message });
    throw new EngineError(-1, message);
  }
  emit({ kind: "restarted", reason });
}

/** Listens to restarts (to show "Restarting…"); returns a function that stops listening. */
export function onEngineRestart(listener: (event: EngineRestartEvent) => void): () => void {
  restartListeners.add(listener);
  return () => restartListeners.delete(listener);
}

function emit(event: EngineRestartEvent): void {
  for (const listener of restartListeners) {
    try {
      listener(event);
    } catch (e) {
      console.error("engine restart listener failed:", e);
    }
  }
}

// A call that aborted the engine, or that timed out and so stopped it, restarts it.
// Failures of the open's own calls are the retry's business, not a restart's.
onCallError((error) => {
  if (settings && !opening && autoRestart && stopsEngine(error)) {
    restartEngine(`engine failed: ${error.message}`).catch(() => {}); // reported through onEngineRestart
  }
});

/** The engine aborted (it stays so until restarted) or a call timed out and stopped it. */
function stopsEngine(error: EngineError): boolean {
  return error.message.includes("Aborted(") || isTimeout(error);
}

/** client.ts's own timeout (the engine was stopped), not an engine error that mentions one. */
function isTimeout(error: EngineError): boolean {
  return error instanceof EngineTimeoutError;
}

/** Failures worth another try: the files are still held by an engine that is going away. */
function isRetryable(error: unknown): error is EngineError {
  return error instanceof EngineError && (/locked|busy|EACCES/i.test(error.message) || isTimeout(error));
}

function openWithRetry(s: Settings): Promise<SessionState> {
  opening ??= openLoop(s).then((state) => {
    opening = undefined;
    if (state.kind === "ready") {
      autoRestart = true;
    }
    return state;
  });
  return opening;
}

async function openLoop(s: Settings): Promise<SessionState> {
  for (let attempt = 0; ; attempt++) {
    try {
      await openEngine(s.engine?.());
      await openCollection({ timeoutMs: s.openTimeoutMs });
      return { kind: "ready" };
    } catch (e) {
      // Whatever half-opened goes: the next try (or the next startSession) starts afresh.
      closeEngine();
      if (attempt >= s.retries || !isRetryable(e)) {
        return { kind: "failed", message: messageOf(e) };
      }
      try {
        s.onRetry?.(attempt + 1, e);
      } catch (failure) {
        console.error("onRetry failed:", failure);
      }
      await new Promise((resolve) => setTimeout(resolve, s.backoffMs * 2 ** attempt));
    }
  }
}

/**
 * Asks for the lock until it is free or `waitMs` has passed (polling every `pollMs`):
 * true if this tab got it, false if another tab still holds it.
 */
async function takeLockWithin(
  locks: LockRequester,
  name: string,
  { waitMs, pollMs }: { waitMs: number; pollMs: number },
): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (await takeLock(locks, name)) {
      return true;
    }
    const left = deadline - Date.now();
    if (left <= 0) {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, left)));
  }
}

/**
 * Asks for the lock without waiting: true if this tab got it (and keeps it until the
 * page goes away), false if another tab holds it.
 */
function takeLock(locks: LockRequester, name: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    locks
      .request(name, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(false);
          return undefined;
        }
        resolve(true);
        return new Promise<void>(() => {}); // never settles: held for the page's life
      })
      .catch(reject);
  });
}

/** `navigator.locks`; without it (no Web Locks API) every tab may open the engine. */
function defaultLocks(): LockRequester {
  const locks = (globalThis.navigator as { locks?: LockRequester } | undefined)?.locks;
  if (locks) {
    return locks;
  }
  console.warn("no Web Locks API: this tab opens the engine without checking for other tabs");
  return { request: async (name, _options, callback) => callback({ name }) };
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
