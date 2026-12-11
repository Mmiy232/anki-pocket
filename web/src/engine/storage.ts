// The collection lives on OPFS: the engine Worker mounts the OPFS root at /anki
// (WASMFS OPFS backend) and rslib opens its SQLite files there, so every answer is a
// small SQLite write (WAL append), never a rewrite of the whole file.
// License: GNU AGPL, version 3 or later.
//
// Path mapping: /anki in the engine is the OPFS root itself. From the page,
// `navigator.storage.getDirectory()` sees /anki/collection.anki2 as "collection.anki2"
// and /anki/collection.media/x.jpg as "collection.media" -> "x.jpg".

import { call, EngineError, openEngine } from "./client";
import { DIR_CLEAR, MOUNT_OPFS } from "./ops";
import { CloseCollectionRequest, OpenCollectionRequest } from "./proto/anki/collection_pb";

export const COLLECTION_DIR = "/anki";
export const COLLECTION_PATH = `${COLLECTION_DIR}/collection.anki2`;
export const MEDIA_FOLDER_PATH = `${COLLECTION_DIR}/collection.media`;
export const MEDIA_DB_PATH = `${COLLECTION_DIR}/collection.media.db2`;
/** Where importer.ts copies packages before importing them. */
export const IMPORT_DIR = `${COLLECTION_DIR}/import`;

/**
 * How long mounting OPFS, and then opening the collection, may each take. The WASMFS
 * OPFS backend can block the engine Worker for good when OPFS misbehaves; past this
 * the engine is stopped and openCollection() rejects, so the page can say so.
 */
export const OPEN_TIMEOUT_MS = 30_000;

/** The open collection: which engine start it belongs to, and the open in progress or done. */
let open: { engine: Promise<void>; done: Promise<void> } | undefined;

/** Imports queued or running (see `holdImportDir`). */
let importDirUsers = 0;

/**
 * Marks IMPORT_DIR as in use until the returned function is called: while it is,
 * opening the collection does not clear the folder. importer.ts holds it from the
 * moment an import is queued until its copy is removed.
 */
export function holdImportDir(): () => void {
  importDirUsers++;
  let released = false;
  return () => {
    if (!released) {
      released = true;
      importDirUsers--;
    }
  };
}

export interface OpenCollectionOptions {
  /** Limit for each of the two steps that can hang (see OPEN_TIMEOUT_MS). */
  timeoutMs?: number;
}

/**
 * Starts the engine if needed, mounts OPFS and opens the collection at
 * /anki/collection.anki2 (rslib creates a new one if the file is absent).
 * Calling it again while the collection is open (or opening) does nothing more.
 */
export function openCollection(options: OpenCollectionOptions = {}): Promise<void> {
  // openEngine() returns the same promise until the engine is closed, so a new one
  // means a new engine (for example after closeEngine()) whose collection is not open.
  const engine = openEngine();
  if (open?.engine !== engine) {
    const done = openOn(engine, options.timeoutMs ?? OPEN_TIMEOUT_MS).catch((e) => {
      if (open?.done === done) {
        open = undefined;
      }
      throw e;
    });
    open = { engine, done };
  }
  return open.done;
}

async function openOn(engine: Promise<void>, timeoutMs: number): Promise<void> {
  // Ask the browser not to evict our data. A refusal is not an error: iOS decides
  // by its own rules (home-screen apps keep their storage).
  await navigator.storage?.persist?.().catch(() => false);
  await engine;
  await call(MOUNT_OPFS, undefined, { timeoutMs });
  await call(
    "openCollection",
    new OpenCollectionRequest({
      collectionPath: COLLECTION_PATH,
      mediaFolderPath: MEDIA_FOLDER_PATH,
      mediaDbPath: MEDIA_DB_PATH,
    }).toBinary(),
    { timeoutMs },
  );
  // A crash (or iOS killing the app) during an import leaves its partial copy behind,
  // and it would count against the storage quota for good. This runs on every open
  // (each engine start, and again after closeCollection()), so it is skipped while an
  // import is queued or running: that import's copy lives there.
  if (importDirUsers === 0) {
    await call(DIR_CLEAR, new TextEncoder().encode(IMPORT_DIR)).catch((e) =>
      console.warn(`could not clear ${IMPORT_DIR}:`, e),
    );
  }
}

/** Closes the collection (checkpoints the WAL into collection.anki2). The engine keeps running. */
export async function closeCollection(): Promise<void> {
  // An open still in progress would race this close to the engine: let it finish.
  await open?.done.catch(() => {});
  const closing = open;
  open = undefined;
  try {
    await call("closeCollection", new CloseCollectionRequest({ downgradeToSchema11: false }).toBinary());
  } catch (e) {
    // rslib's closeCollection only fails when no collection is open ("CollectionNotOpen");
    // any other failure (the engine never got the call) leaves it open as it was.
    const notOpen = e instanceof EngineError && e.message === "CollectionNotOpen";
    if (!notOpen && open === undefined) {
      open = closing;
    }
    throw e;
  }
}

/** Bytes this origin uses and may use, as the browser estimates them. */
export async function storageUsage(): Promise<{ usedBytes: number; quotaBytes: number }> {
  const { usage, quota } = await navigator.storage.estimate();
  return { usedBytes: usage ?? 0, quotaBytes: quota ?? 0 };
}
