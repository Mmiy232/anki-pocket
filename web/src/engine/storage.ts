// The collection lives on OPFS: the engine Worker mounts the OPFS root at /anki
// (WASMFS OPFS backend) and rslib opens its SQLite files there, so every answer is a
// small SQLite write (WAL append), never a rewrite of the whole file.
// License: GNU AGPL, version 3 or later.
//
// Path mapping: /anki in the engine is the OPFS root itself. From the page,
// `navigator.storage.getDirectory()` sees /anki/collection.anki2 as "collection.anki2"
// and /anki/collection.media/x.jpg as "collection.media" -> "x.jpg".

import { call, openEngine } from "./client";
import { CloseCollectionRequest, OpenCollectionRequest } from "./proto/anki/collection_pb";

export const COLLECTION_DIR = "/anki";
export const COLLECTION_PATH = `${COLLECTION_DIR}/collection.anki2`;
export const MEDIA_FOLDER_PATH = `${COLLECTION_DIR}/collection.media`;
export const MEDIA_DB_PATH = `${COLLECTION_DIR}/collection.media.db2`;

/** Worker op that mounts OPFS at /anki (`MOUNT_OPFS` in worker.ts; not imported so the page bundle stays small). */
const MOUNT_OPFS = "$mountOpfs";

/**
 * Starts the engine if needed, mounts OPFS and opens the collection at
 * /anki/collection.anki2 (rslib creates a new one if the file is absent).
 */
export async function openCollection(): Promise<void> {
  // Ask the browser not to evict our data. A refusal is not an error: iOS decides
  // by its own rules (home-screen apps keep their storage).
  await navigator.storage?.persist?.().catch(() => false);
  await openEngine();
  await call(MOUNT_OPFS);
  await call(
    "openCollection",
    new OpenCollectionRequest({
      collectionPath: COLLECTION_PATH,
      mediaFolderPath: MEDIA_FOLDER_PATH,
      mediaDbPath: MEDIA_DB_PATH,
    }).toBinary(),
  );
}

/** Closes the collection (checkpoints the WAL into collection.anki2). The engine keeps running. */
export async function closeCollection(): Promise<void> {
  await call("closeCollection", new CloseCollectionRequest({ downgradeToSchema11: false }).toBinary());
}

/** Bytes this origin uses and may use, as the browser estimates them. */
export async function storageUsage(): Promise<{ usedBytes: number; quotaBytes: number }> {
  const { usage, quota } = await navigator.storage.estimate();
  return { usedBytes: usage ?? 0, quotaBytes: quota ?? 0 };
}
