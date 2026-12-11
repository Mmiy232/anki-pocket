// Anki Pocket engine host: loads the wasm engine (Anki's rslib) and runs commands on
// it. In the browser this file is the entry of the engine Web Worker; the same
// EngineHandler also runs in-process (Node tests, see client.ts).
// License: GNU AGPL, version 3 or later.

import { BackendError } from "./proto/anki/backend_pb";
import methods from "./methods.json";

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
  _malloc(size: number): number;
  _free(ptr: number): void;
  /** The live WebAssembly.Memory (exported by the engine build). */
  wasmMemory: { readonly buffer: ArrayBufferLike };
  FS: unknown;
}

/** `open` starts the engine (input = encoded BackendInit); anything else is a method name. */
export const OPEN = "$open";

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

  /** Handles one request. Never throws: failures become `ok: false` responses. */
  async handle(req: EngineRequest): Promise<EngineResponse> {
    try {
      if (req.method === OPEN) {
        return await this.open(req);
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
