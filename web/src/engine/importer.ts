// Import of Anki packages (.apkg), built for decks of a gigabyte or more.
// License: GNU AGPL, version 3 or later.
//
// 1. Copy: the picked File is read with `file.stream()` and sent to the engine Worker
//    in chunks of CHUNK_BYTES; the Worker writes each one straight into OPFS at
//    /anki/import/<name> (a sync access handle, see `$fileBegin` in worker.ts). One
//    chunk is in flight at a time, so the page holds about one chunk, and the bytes
//    never pass through the engine's (wasm) memory.
// 2. Import: rslib's importAnkiPackage reads that file through WASMFS as a zip
//    (ZipArchive<File>: entry by entry, never the whole file) and streams each media
//    file into /anki/collection.media.
// 3. The copy is removed, also when anything fails.

import { call } from "./client";
import { FILE_BEGIN, FILE_END, FILE_REMOVE, FILE_STAT, FILE_WRITE } from "./ops";
import { ImportAnkiPackageOptions, ImportAnkiPackageRequest, ImportResponse } from "./proto/anki/import_export_pb";
import { holdImportDir, IMPORT_DIR, openCollection } from "./storage";

export { IMPORT_DIR };

/** Bytes per chunk sent to the engine Worker. */
const CHUNK_BYTES = 8 * 1024 * 1024;

/**
 * "copy": bytes of the file copied so far (`done` of `total`).
 * "import": the engine's import; reported as 0 of 1 when it starts and 1 of 1 when it
 * ends, because the engine Worker is busy (one synchronous call) until then.
 */
export interface ImportProgress {
  phase: "copy" | "import";
  done: number;
  total: number;
  /** Copy phase only: chunks written to the engine Worker so far. */
  chunks?: number;
}

export interface ImportResult {
  notesAdded: number;
  notesUpdated: number;
}

/**
 * Imports an .apkg with Anki's default options (opening the collection first if
 * needed). Rejects with EngineError if the engine cannot import it; the collection is
 * then unchanged (rslib imports in one transaction).
 */
export function importPackage(
  file: File,
  onProgress: (p: ImportProgress) => void,
  /** Diagnostics: gets the `$fileStat` JSON (what OPFS and WASMFS see of the copy) before the engine imports it. */
  onDiag?: (json: string) => void,
): Promise<ImportResult> {
  // One import at a time: they share one temp copy per file name and one worker write
  // handle, so two at once would clobber each other. From now until its copy is
  // removed, opening the collection leaves the import folder alone.
  const release = holdImportDir();
  const run = queue.then(() => importNow(file, onProgress, onDiag)).finally(release);
  queue = run.then(
    () => {},
    () => {},
  );
  return run;
}

/** The last queued import (always resolved, whatever its outcome). */
let queue: Promise<void> = Promise.resolve();

async function importNow(
  file: File,
  onProgress: (p: ImportProgress) => void,
  onDiag?: (json: string) => void,
): Promise<ImportResult> {
  await openCollection();
  const path = `${IMPORT_DIR}/${safeFileName(file.name)}`;
  try {
    await copyIntoEngine(file, path, onProgress);
    if (onDiag) {
      // Diagnostics only: if they fail, say so and import anyway.
      onDiag(
        await call(FILE_STAT, encodePath(path)).then(
          (out) => new TextDecoder().decode(out),
          (e) => JSON.stringify({ error: e instanceof Error ? e.message : String(e) }),
        ),
      );
    }
    onProgress({ phase: "import", done: 0, total: 1 });
    const request = new ImportAnkiPackageRequest({ packagePath: path, options: new ImportAnkiPackageOptions() });
    const response = ImportResponse.fromBinary(await call("importAnkiPackage", request.toBinary()));
    onProgress({ phase: "import", done: 1, total: 1 });
    return { notesAdded: response.log?.new.length ?? 0, notesUpdated: response.log?.updated.length ?? 0 };
  } finally {
    // A failed removal must not hide the import's own result or error. The copy
    // left behind is replaced by the next import of a file with this name.
    await call(FILE_REMOVE, encodePath(path)).catch((e) => console.warn(`could not remove ${path}:`, e));
  }
}

async function copyIntoEngine(file: File, path: string, onProgress: (p: ImportProgress) => void): Promise<void> {
  const total = file.size;
  onProgress({ phase: "copy", done: 0, total });
  await call(FILE_BEGIN, encodePath(path));
  const reader = file.stream().getReader();
  // One buffer, reused: `call` posts a copy of it, and waits until it is written.
  const chunk = new Uint8Array(Math.min(CHUNK_BYTES, Math.max(total, 1)));
  let used = 0;
  let done = 0;
  let chunks = 0;
  const send = async () => {
    await call(FILE_WRITE, chunk.subarray(0, used));
    done += used;
    used = 0;
    chunks++;
    onProgress({ phase: "copy", done, total, chunks });
  };
  try {
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) {
        break;
      }
      for (let at = 0; at < value.length; ) {
        const n = Math.min(value.length - at, chunk.length - used);
        chunk.set(value.subarray(at, at + n), used);
        used += n;
        at += n;
        if (used === chunk.length) {
          await send();
        }
      }
    }
    if (used > 0) {
      await send();
    }
  } catch (e) {
    await reader.cancel().catch(() => {});
    throw e;
  }
  await call(FILE_END);
  if (done !== total) {
    throw new Error(`copied ${done} of ${total} bytes of ${file.name}`);
  }
}

/** The picked file's name as one safe path part ("deck.apkg" if nothing is left). */
function safeFileName(name: string): string {
  const safe = name.replace(/[/\\:\0]/g, "_").replace(/^\.+/, "").trim();
  return safe || "deck.apkg";
}

function encodePath(path: string): Uint8Array {
  return new TextEncoder().encode(path);
}
