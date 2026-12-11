// Names of the engine Worker's own operations (not backend methods; see worker.ts).
// A separate tiny module, so page code can name them without bundling the worker.
// License: GNU AGPL, version 3 or later.

/** Starts the engine (input = encoded BackendInit). */
export const OPEN = "$open";

/**
 * Mounts the OPFS root at /anki (see `ap_mount_opfs` in engine/src/main.rs). No input,
 * empty output; calling it again is a no-op. Runs on the Worker, never on the page.
 */
export const MOUNT_OPFS = "$mountOpfs";

/**
 * Starts writing a file in /anki/import (input = UTF-8 path, e.g. "/anki/import/x.apkg";
 * any other path is refused). Parent folders are created; an existing file is
 * replaced. One write at a time.
 */
export const FILE_BEGIN = "$fileBegin";

/** Appends the input bytes to the file started by FILE_BEGIN. */
export const FILE_WRITE = "$fileWrite";

/** Flushes and closes the file started by FILE_BEGIN. */
export const FILE_END = "$fileEnd";

/** Removes a file in /anki/import (input = UTF-8 path; others are refused). A missing file is not an error. */
export const FILE_REMOVE = "$fileRemove";

/**
 * Debug (import diagnostics): input = UTF-8 path in /anki/import (same allow-list as
 * the other `$file*` ops); output = UTF-8 JSON with the file's size and first 4 bytes
 * and whether its last 22..65557 bytes hold the zip end signature 50 4b 05 06, as seen
 * through OPFS (`opfs`) and through WASMFS (`wasmfs`, the layer rslib reads). Reads
 * only a few bytes and one small tail; changes nothing.
 */
export const FILE_STAT = "$fileStat";

/** Debug: output = UTF-8 JSON `{"wasmBytes": n}`, the engine's current WebAssembly memory size. */
export const MEMORY = "$memory";

/**
 * Removes everything inside /anki/import (input = UTF-8 "/anki/import", the only folder
 * it accepts); the folder stays. A missing folder is not an error. Use it only while
 * nothing writes there.
 */
export const DIR_CLEAR = "$dirClear";

/**
 * Reads a media file (input = UTF-8 file name inside /anki/collection.media, no path);
 * output = the file's bytes. Fails if the file is missing.
 */
export const READ_MEDIA = "$readMedia";
