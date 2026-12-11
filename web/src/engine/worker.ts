// Anki Pocket engine host: loads the wasm engine (Anki's rslib) and runs commands on
// it. In the browser this file is the entry of the engine Web Worker; the same
// EngineHandler also runs in-process (Node tests, see client.ts).
// License: GNU AGPL, version 3 or later.

import { BackendError } from "./proto/anki/backend_pb";
import methods from "./methods.json";
import { DIR_CLEAR, FILE_BEGIN, FILE_END, FILE_REMOVE, FILE_STAT, FILE_WRITE, MEMORY, MOUNT_OPFS, OPEN, READ_MEDIA } from "./ops";

export { MOUNT_OPFS, OPEN } from "./ops";

/** The `ap_*` C ABI of engine/src/main.rs plus the Emscripten runtime bits we use. */
export interface EngineModule {
  _ap_open(initPtr: number, initLen: number): number;
  _ap_command(
    service: number,
    method: number,
    inPtr: number,
    inLen: number,
    outPtrPtr: number,
    outLenPtr: number,
  ): number;
  _ap_free(ptr: number, len: number): void;
  /** Mounts the OPFS root at /anki; 0 = ok. Must run off the browser main thread. */
  _ap_mount_opfs(): number;
  _malloc(size: number): number;
  _free(ptr: number): void;
  /** The live WebAssembly.Memory (exported by the engine build). */
  wasmMemory: { readonly buffer: ArrayBufferLike };
  /** Emscripten's WASMFS JS API (only the part we use). `unlink` returns 0 or -errno. */
  FS: {
    unlink(path: string): number;
    stat(path: string): { size: number };
    open(path: string, flags: string): { fd: number };
    read(stream: { fd: number }, buffer: Uint8Array, offset: number, length: number, position: number): number;
    close(stream: { fd: number }): void;
  };
}

// Besides backend methods (by name, see methods.json) the worker has its own ops,
// named in ops.ts: `$open` starts the engine (input = encoded BackendInit), `$mountOpfs`
// mounts OPFS at /anki, `$file*` write and remove files in /anki/import (and `$dirClear`
// empties it), `$memory` reports the engine's memory size.

export interface EngineRequest {
  id: number;
  method: string;
  input?: Uint8Array;
  /** `$open` only: URL of the Emscripten glue (anki-wasm.js). */
  enginePath?: string;
}

export type EngineResponse =
  | { id: number; ok: true; output: Uint8Array }
  | { id: number; ok: false; kind: number; message: string };

/** `kind` of errors that do not come from the backend (BackendError kinds are >= 0). */
export const KIND_HOST = -1;

const methodMap: Record<string, readonly [number, number]> = methods as unknown as Record<string, readonly [number, number]>;

function fail(id: number, message: string, kind = KIND_HOST): EngineResponse {
  return { id, ok: false, kind, message };
}

export class EngineHandler {
  private module: EngineModule | undefined;
  private opening: Promise<void> | undefined;
  private opfsChecked = false;
  private opfsMounted = false;
  /** The file FILE_BEGIN opened, until FILE_END. */
  private writing: { path: string; access: SyncAccessHandle; offset: number } | undefined;

  /** Handles one request. Never throws: failures become `ok: false` responses. */
  async handle(req: EngineRequest): Promise<EngineResponse> {
    try {
      if (req.method === OPEN) {
        return await this.open(req);
      }
      if (req.method === MOUNT_OPFS) {
        return await this.mountOpfs(req.id);
      }
      switch (req.method) {
        case FILE_BEGIN:
          return await this.fileBegin(req.id, importFilePath(req.input));
        case FILE_WRITE:
          return this.fileWrite(req.id, req.input ?? new Uint8Array());
        case FILE_END:
          return this.fileEnd(req.id);
        case FILE_STAT:
          return await this.fileStat(req.id, importFilePath(req.input));
        case FILE_REMOVE:
          return await this.fileRemove(req.id, importFilePath(req.input));
        case MEMORY:
          return this.memory(req.id);
        case DIR_CLEAR:
          return await this.dirClear(req.id, importDirPath(req.input));
        case READ_MEDIA:
          return await this.readMedia(req.id, req.input);
      }
      const entry = Object.hasOwn(methodMap, req.method) ? methodMap[req.method] : undefined;
      if (!entry) {
        return fail(req.id, `unknown method: ${req.method}`);
      }
      if (!this.module) {
        return fail(req.id, "engine not open");
      }
      return this.command(req.id, this.module, entry, req.input ?? new Uint8Array());
    } catch (e) {
      return fail(req.id, e instanceof Error ? e.message : String(e));
    }
  }

  private async open(req: EngineRequest): Promise<EngineResponse> {
    if (this.module || this.opening) {
      return fail(req.id, "engine already open");
    }
    if (!req.enginePath) {
      return fail(req.id, "enginePath missing");
    }
    this.opening = (async () => {
      const { default: createAnkiEngine } = await import(/* @vite-ignore */ req.enginePath!);
      const module: EngineModule = await createAnkiEngine();
      if (!module.wasmMemory) {
        throw new Error("engine build does not export wasmMemory");
      }
      const [ptr, len] = copyIn(module, req.input ?? new Uint8Array());
      try {
        if (module._ap_open(ptr, len) !== 1) {
          throw new Error("ap_open failed");
        }
      } finally {
        module._free(ptr);
      }
      this.module = module;
    })();
    try {
      await this.opening;
    } finally {
      this.opening = undefined;
    }
    return { id: req.id, ok: true, output: new Uint8Array() };
  }

  private async mountOpfs(id: number): Promise<EngineResponse> {
    if (!this.module) {
      return fail(id, "engine not open");
    }
    if (typeof this.module._ap_mount_opfs !== "function") {
      return fail(id, "engine build has no ap_mount_opfs");
    }
    if (!this.opfsChecked) {
      // The WASMFS OPFS backend blocks this thread on every call and does not
      // always report OPFS failures (some never finish), so check first that this
      // browser gives a Worker what the backend needs: a sync access handle.
      await checkOpfs();
      this.opfsChecked = true;
    }
    const code = this.module._ap_mount_opfs();
    if (code !== 0) {
      return fail(id, `mounting OPFS at /anki failed (code ${code})`);
    }
    this.opfsMounted = true;
    return { id, ok: true, output: new Uint8Array() };
  }

  /**
   * Opens `path` (in /anki/import) for writing, replacing any file there. The bytes go
   * straight to OPFS through a sync access handle on this Worker: no copy in the
   * engine's memory. WASMFS finds the file later by name, because the OPFS backend
   * looks up names it has not cached in OPFS itself; removing any old file through
   * WASMFS first makes sure it has no stale entry for this name cached.
   */
  private async fileBegin(id: number, path: string): Promise<EngineResponse> {
    const m = this.mountedModule();
    this.closeWrite();
    unlinkInEngine(m, path);
    const handle = await opfsFile(path, true);
    const access = await (handle as FileSystemFileHandle & {
      createSyncAccessHandle(): Promise<SyncAccessHandle>;
    }).createSyncAccessHandle();
    access.truncate(0);
    this.writing = { path, access, offset: 0 };
    return { id, ok: true, output: new Uint8Array() };
  }

  private fileWrite(id: number, bytes: Uint8Array): EngineResponse {
    if (!this.writing) {
      return fail(id, "no file is being written");
    }
    const { path, access, offset } = this.writing;
    const written = access.write(bytes, { at: offset });
    this.writing.offset += written;
    if (written !== bytes.length) {
      this.closeWrite();
      return fail(id, `short write to ${path}: ${written} of ${bytes.length} bytes (storage full?)`);
    }
    return { id, ok: true, output: new Uint8Array() };
  }

  private fileEnd(id: number): EngineResponse {
    if (!this.writing) {
      return fail(id, "no file is being written");
    }
    const { access } = this.writing;
    this.writing = undefined;
    try {
      access.flush();
    } finally {
      access.close();
    }
    return { id, ok: true, output: new Uint8Array() };
  }

  /**
   * Debug: what OPFS and WASMFS each see of `path` (see FILE_STAT). Each layer's failure
   * is reported in its own entry instead of failing the op.
   */
  private async fileStat(id: number, path: string): Promise<EngineResponse> {
    const m = this.mountedModule();
    const out: Record<string, unknown> = { path };
    try {
      const file = await (await opfsFile(path, false)).getFile();
      out.opfs = await describeBytes(file.size, async (at, n) => new Uint8Array(await file.slice(at, at + n).arrayBuffer()));
    } catch (e) {
      out.opfs = { error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
    }
    let stream: { fd: number } | undefined;
    try {
      const size = m.FS.stat(path).size;
      stream = m.FS.open(path, "r");
      const s = stream;
      out.wasmfs = await describeBytes(size, async (at, n) => {
        const buf = new Uint8Array(n);
        const got = m.FS.read(s, buf, 0, n, at);
        return buf.subarray(0, got);
      });
    } catch (e) {
      out.wasmfs = { error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
    } finally {
      try {
        if (stream) m.FS.close(stream);
      } catch {
        // the diagnostic must not fail because closing did
      }
    }
    return { id, ok: true, output: new TextEncoder().encode(JSON.stringify(out)) };
  }

  /**
   * Removes `path` (in /anki/import); a missing file is fine. Goes through WASMFS so its
   * cache stays right; if WASMFS cannot (it fails while it has the file open), the
   * file is removed in OPFS directly.
   */
  private async fileRemove(id: number, path: string): Promise<EngineResponse> {
    const m = this.mountedModule();
    if (this.writing?.path === path) {
      this.closeWrite();
    }
    if (unlinkInEngine(m, path)) {
      return { id, ok: true, output: new Uint8Array() };
    }
    const { dir, name } = await opfsParent(path, false);
    try {
      await dir.removeEntry(name);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "NotFoundError")) {
        throw e;
      }
    }
    return { id, ok: true, output: new Uint8Array() };
  }

  /** Removes every entry of the OPFS folder `path` (only /anki/import); the folder stays. */
  private async dirClear(id: number, path: string): Promise<EngineResponse> {
    this.mountedModule();
    if (this.writing?.path.startsWith(`${path}/`)) {
      this.closeWrite();
    }
    let dir = await navigator.storage.getDirectory();
    for (const part of path.split("/").slice(2)) {
      try {
        dir = await dir.getDirectoryHandle(part);
      } catch (e) {
        if (e instanceof DOMException && e.name === "NotFoundError") {
          return { id, ok: true, output: new Uint8Array() };
        }
        throw e;
      }
    }
    const names: string[] = [];
    for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) {
      names.push(name);
    }
    for (const name of names) {
      await dir.removeEntry(name, { recursive: true });
    }
    return { id, ok: true, output: new Uint8Array() };
  }

  /**
   * Reads one file of /anki/collection.media for the page. Done here, in the Worker
   * that owns OPFS access for the engine, so the page never opens files the engine
   * may hold (Safari's access handles are exclusive).
   */
  private async readMedia(id: number, input: Uint8Array | undefined): Promise<EngineResponse> {
    const name = new TextDecoder().decode(input ?? new Uint8Array());
    if (!name || name === "." || name === ".." || /[/\\\0]/.test(name)) {
      throw new Error(`not a media file name: ${JSON.stringify(name)}`);
    }
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("collection.media");
    const file = await (await dir.getFileHandle(name)).getFile();
    return { id, ok: true, output: new Uint8Array(await file.arrayBuffer()) };
  }

  private memory(id: number): EngineResponse {
    if (!this.module) {
      return fail(id, "engine not open");
    }
    const json = JSON.stringify({ wasmBytes: this.module.wasmMemory.buffer.byteLength });
    return { id, ok: true, output: new TextEncoder().encode(json) };
  }

  private mountedModule(): EngineModule {
    if (!this.module || !this.opfsMounted) {
      throw new Error("OPFS not mounted (call $mountOpfs first)");
    }
    return this.module;
  }

  private closeWrite(): void {
    const access = this.writing?.access;
    this.writing = undefined;
    access?.close();
  }

  private command(
    id: number,
    m: EngineModule,
    [service, method]: readonly [number, number],
    input: Uint8Array,
  ): EngineResponse {
    const [inPtr, inLen] = copyIn(m, input);
    const outPtrPtr = m._malloc(8);
    try {
      const code = m._ap_command(service, method, inPtr, inLen, outPtrPtr, outPtrPtr + 4);
      // Views are made after the call: the engine may have grown (and so replaced) the memory.
      const words = new Uint32Array(m.wasmMemory.buffer);
      const outPtr = words[outPtrPtr >>> 2];
      const outLen = words[(outPtrPtr + 4) >>> 2];
      const output = new Uint8Array(m.wasmMemory.buffer).slice(outPtr, outPtr + outLen);
      m._ap_free(outPtr, outLen);
      if (code === 0) {
        return { id, ok: true, output };
      }
      const error = BackendError.fromBinary(output);
      return fail(id, error.message, error.kind);
    } finally {
      m._free(inPtr);
      m._free(outPtrPtr);
    }
  }
}

/** The part of FileSystemSyncAccessHandle we use (not in every DOM lib yet). */
interface SyncAccessHandle {
  write(buffer: ArrayBufferView, options?: { at?: number }): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
}

/**
 * The only folder the `$file*` and `$dirClear` ops may touch: import copies live here.
 * Everything else under /anki (collection.anki2 and its WAL, collection.media, the
 * media DB) is rslib's alone; a stray op there could truncate or delete the collection.
 */
const IMPORT_DIR = "/anki/import";

/** The input of a `$file*` op: a UTF-8 path of a file in /anki/import (no "." or ".." parts). */
function importFilePath(input: Uint8Array | undefined): string {
  const path = new TextDecoder().decode(input ?? new Uint8Array());
  const parts = path.split("/");
  // "/anki/import/a.apkg" -> ["", "anki", "import", "a.apkg"]
  const inImportDir = parts.slice(0, 3).join("/") === IMPORT_DIR && parts.length >= 4;
  if (!inImportDir || parts.slice(3).some((p) => !p || p === "." || p === "..")) {
    throw new Error(`only files in ${IMPORT_DIR} can be written or removed: ${JSON.stringify(path)}`);
  }
  return path;
}

/** The input of `$dirClear`: exactly "/anki/import". */
function importDirPath(input: Uint8Array | undefined): string {
  const path = new TextDecoder().decode(input ?? new Uint8Array());
  if (path !== IMPORT_DIR) {
    throw new Error(`only ${IMPORT_DIR} can be cleared: ${JSON.stringify(path)}`);
  }
  return path;
}

/** Size, first 4 bytes (hex) and zip-EOCD presence in the last 22..65557 bytes, via `read(at, n)`. */
async function describeBytes(
  size: number,
  read: (at: number, n: number) => Promise<Uint8Array>,
): Promise<{ size: number; head: string; tailBytes: number; tailEocd: boolean }> {
  const head = await read(0, Math.min(4, size));
  const tailBytes = Math.min(size, 65557);
  const tail = await read(size - tailBytes, tailBytes);
  let tailEocd = false;
  for (let i = tail.length - 22; i >= 0 && !tailEocd; i--) {
    tailEocd = tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6;
  }
  return { size, head: hex(head), tailBytes: tail.length, tailEocd };
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(" ");
}

/** Removes `path` through WASMFS. True if it is gone (removed, or was never there). */
function unlinkInEngine(m: EngineModule, path: string): boolean {
  const ENOENT = 44; // Emscripten's errno numbering
  const code = m.FS.unlink(path);
  return code === 0 || code === -ENOENT;
}

/**
 * The OPFS folder holding `path` (/anki is the OPFS root, see storage.ts) and the
 * file's name in it. With `create`, missing folders are made.
 */
async function opfsParent(path: string, create: boolean): Promise<{ dir: FileSystemDirectoryHandle; name: string }> {
  const parts = path.split("/").slice(2);
  const name = parts.pop()!;
  let dir = await navigator.storage.getDirectory();
  for (const part of parts) {
    dir = await dir.getDirectoryHandle(part, { create });
  }
  return { dir, name };
}

async function opfsFile(path: string, create: boolean): Promise<FileSystemFileHandle> {
  const { dir, name } = await opfsParent(path, create);
  return dir.getFileHandle(name, { create });
}

/** Name of the scratch file `checkOpfs` creates and removes in the OPFS root. */
const OPFS_PROBE = ".anki-pocket-probe";

/** Throws "OPFS unavailable: <browser error>" unless this Worker can open an OPFS sync access handle. */
async function checkOpfs(): Promise<void> {
  let root: FileSystemDirectoryHandle | undefined;
  try {
    root = await navigator.storage.getDirectory();
    const file = await root.getFileHandle(OPFS_PROBE, { create: true });
    const handle = await (file as FileSystemFileHandle & {
      createSyncAccessHandle(): Promise<{ close(): void }>;
    }).createSyncAccessHandle();
    handle.close();
  } catch (e) {
    throw new Error(`OPFS unavailable: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
  } finally {
    await root?.removeEntry(OPFS_PROBE).catch(() => {});
  }
}

/** Copies bytes into engine memory (caller frees). Views are never cached across calls. */
function copyIn(m: EngineModule, bytes: Uint8Array): [number, number] {
  const ptr = m._malloc(Math.max(bytes.length, 1));
  new Uint8Array(m.wasmMemory.buffer).set(bytes, ptr);
  return [ptr, bytes.length];
}

// Web Worker entry: only when this file is the worker's own script.
declare const WorkerGlobalScope: unknown;
if (typeof WorkerGlobalScope !== "undefined" && self instanceof (WorkerGlobalScope as typeof EventTarget)) {
  const handler = new EngineHandler();
  const scope = self as unknown as {
    onmessage: ((e: MessageEvent<EngineRequest>) => void) | null;
    postMessage(message: unknown, transfer: Transferable[]): void;
  };
  scope.onmessage = async (e) => {
    const res = await handler.handle(e.data);
    scope.postMessage(res, res.ok ? [res.output.buffer] : []);
  };
}
