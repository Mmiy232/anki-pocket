import { call } from "./client";
import { ExportCollectionPackageRequest, ImportCollectionPackageRequest } from "./proto/anki/import_export_pb";
import {
  openCollection,
  closeCollection,
  forgetClosedCollection,
  COLLECTION_PATH,
  MEDIA_FOLDER_PATH,
  MEDIA_DB_PATH,
  IMPORT_DIR,
  holdImportDir,
} from "./storage";
import { copyIntoEngine } from "./importer";

async function folder() {
  return (await navigator.storage.getDirectory()).getDirectoryHandle("backups", { create: true });
}
export async function backups() {
  const dir = await folder();
  const files: File[] = [];
  for await (const handle of (
    dir as FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle> }
  ).values()) {
    if (handle.kind === "file" && handle.name.endsWith(".colpkg"))
      files.push(await (handle as FileSystemFileHandle).getFile());
  }
  return files.sort((a, b) => b.lastModified - a.lastModified);
}
export async function backupNow(prefix = "pocket") {
  const dir = await folder();
  await (await navigator.storage.getDirectory()).getDirectoryHandle("collection.media", { create: true });
  const name = prefix + "-" + new Date().toISOString().replace(/:/g, "-") + ".colpkg";
  try {
    await call(
      "exportCollectionPackage",
      new ExportCollectionPackageRequest({ outPath: "/anki/backups/" + name, includeMedia: true }).toBinary(),
      { timeoutMs: 300000 },
    );
    forgetClosedCollection();
  } finally {
    await openCollection();
  }
  const file = await (await dir.getFileHandle(name)).getFile();
  await validate(file);
  return file;
}
async function validate(file: File) {
  const head = await file.slice(0, 4096).text();
  const tail = await file.slice(-262144).text();
  if (
    !file.name.endsWith(".colpkg") ||
    !head.startsWith("PK\x03\x04") ||
    !tail.includes("PK\x05\x06") ||
    !(head + tail).includes("collection.anki2")
  )
    throw Error("Choose a valid collection backup (.colpkg).");
}
export async function restore(file: File) {
  await validate(file);
  await backupNow("before-restore");
  const release = holdImportDir();
  const path = IMPORT_DIR + "/restore.colpkg";
  try {
    await copyIntoEngine(file, path, () => {});
    await closeCollection();
    await call(
      "importCollectionPackage",
      new ImportCollectionPackageRequest({
        backupPath: path,
        colPath: COLLECTION_PATH,
        mediaFolder: MEDIA_FOLDER_PATH,
        mediaDb: MEDIA_DB_PATH,
      }).toBinary(),
      { timeoutMs: 300000 },
    );
  } finally {
    release();
    await openCollection();
  }
}
