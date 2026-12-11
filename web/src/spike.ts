// Bare engine spike page: each button runs one engine step and logs it. Playwright
// tests call the same steps through `window.spike`.
// License: GNU AGPL, version 3 or later.

import { ensureIsolation } from "./coi";
import { call, closeEngine } from "./engine/client";
import { importPackage, type ImportProgress, type PackageOptions } from "./engine/importer";
import { FILE_BEGIN, FILE_END, FILE_REMOVE, MEMORY } from "./engine/ops";
import { answer, deckCounts, nextCard, type QueuedCard, type Rating, type ReviewCard } from "./engine/review";
import { cardAssets, cardDocument } from "./app/card-frame";
import { closeCollection, openCollection, storageUsage } from "./engine/storage";
import { restartEngine, startSession as startEngineSession, type SessionOptions, type SessionState } from "./engine/session";
import { Card, CardId } from "./engine/proto/anki/cards_pb";
import { GetRetentionWorkloadRequest, GetRetentionWorkloadResponse } from "./engine/proto/anki/deck_config_pb";
import { DeckId, DeckNames, GetDeckNamesRequest } from "./engine/proto/anki/decks_pb";
import { String as GenericString } from "./engine/proto/anki/generic_pb";
import { AddNoteRequest, AddNoteResponse, AddNotesRequest, AddNotesResponse, Note } from "./engine/proto/anki/notes_pb";
import { NotetypeId } from "./engine/proto/anki/notetypes_pb";
import { ExportCollectionPackageRequest } from "./engine/proto/anki/import_export_pb";
import {
  CardAnswer,
  CardAnswer_Rating,
  ComputeFsrsParamsRequest,
  ComputeFsrsParamsResponse,
  GetQueuedCardsRequest,
  QueuedCards,
} from "./engine/proto/anki/scheduler_pb";
import { SearchRequest, SearchResponse } from "./engine/proto/anki/search_pb";

const DEFAULT_DECK = 1n;

async function basicNote(front: string, back: string): Promise<Note> {
  const ntid = NotetypeId.fromBinary(await call("getNotetypeIdByName", new GenericString({ val: "Basic" }).toBinary()));
  const note = Note.fromBinary(await call("newNote", ntid.toBinary()));
  note.fields = [front, back];
  return note;
}

/** Adds a Basic note to the Default deck; returns its id. */
async function addBasicNote(front: string, back = ""): Promise<string> {
  const note = await basicNote(front, back);
  const res = AddNoteResponse.fromBinary(
    await call("addNote", new AddNoteRequest({ note, deckId: DEFAULT_DECK }).toBinary()),
  );
  return res.noteId.toString();
}

/** Number of cards matching an Anki search. */
async function searchCount(search: string): Promise<number> {
  return SearchResponse.fromBinary(await call("searchCards", new SearchRequest({ search }).toBinary())).ids.length;
}

/** Answers the first queued card of the current deck Good (at `answeredAtMillis`, default now); returns its id. */
async function answerFirstGood(answeredAtMillis = Date.now()): Promise<string> {
  const queued = QueuedCards.fromBinary(await call("getQueuedCards", new GetQueuedCardsRequest({ fetchLimit: 1 }).toBinary()));
  const first = queued.cards[0];
  if (!first?.card || !first.states) {
    throw new Error("no card in the queue");
  }
  const answer = new CardAnswer({
    cardId: first.card.id,
    currentState: first.states.current,
    newState: first.states.good,
    rating: CardAnswer_Rating.GOOD,
    answeredAtMillis: BigInt(answeredAtMillis),
    millisecondsTaken: 1000,
  });
  await call("answerCard", answer.toBinary());
  return first.card.id.toString();
}

async function cardReps(cardId: string): Promise<number> {
  return Card.fromBinary(await call("getCard", new CardId({ cid: BigInt(cardId) }).toBinary())).reps;
}

/**
 * Adds notes until their fields hold about `totalBytes` (Basic notes, `batch` per call).
 * Returns the number of notes added.
 */
async function seed(totalBytes: number, noteBytes = 10_000, batch = 250): Promise<number> {
  const template = await basicNote("", "");
  const filler = "lorem ipsum dolor sit amet ".repeat(Math.ceil(noteBytes / 27)).slice(0, noteBytes);
  const count = Math.ceil(totalBytes / noteBytes);
  for (let start = 0; start < count; start += batch) {
    const requests: AddNoteRequest[] = [];
    for (let i = start; i < Math.min(count, start + batch); i++) {
      const note = template.clone();
      note.fields = [`seed ${i}`, `${i} ${filler}`];
      requests.push(new AddNoteRequest({ note, deckId: DEFAULT_DECK }));
    }
    AddNotesResponse.fromBinary(await call("addNotes", new AddNotesRequest({ requests }).toBinary()));
  }
  return count;
}

export interface OpfsFile {
  size: number;
  lastModified: number;
}

/**
 * Files in the OPFS root, read from this (main) thread. The engine mounts the OPFS
 * root at /anki, so "collection.anki2" here is /anki/collection.anki2 there.
 */
async function opfsFiles(): Promise<Record<string, OpfsFile | { error: string }>> {
  const root = await navigator.storage.getDirectory();
  const out: Record<string, OpfsFile | { error: string }> = {};
  for await (const [name, handle] of (root as unknown as AsyncIterable<[string, FileSystemHandle]>)) {
    if (handle.kind !== "file") {
      continue;
    }
    try {
      const file = await (handle as FileSystemFileHandle).getFile();
      out[name] = { size: file.size, lastModified: file.lastModified };
    } catch (e) {
      out[name] = { error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
    }
  }
  return out;
}

/** Number of notes in the collection. */
async function noteCount(): Promise<number> {
  return SearchResponse.fromBinary(await call("searchNotes", new SearchRequest({ search: "" }).toBinary())).ids.length;
}

/** Names of the entries of one folder in the OPFS root ([] if it does not exist). */
async function opfsDir(name: string): Promise<string[]> {
  const root = await navigator.storage.getDirectory();
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await root.getDirectoryHandle(name);
  } catch {
    return [];
  }
  const names: string[] = [];
  for await (const entry of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) {
    names.push(entry);
  }
  return names.sort();
}

/** Debug: size of the engine's WebAssembly memory in bytes (it only grows, so this is also its peak). */
async function engineMemory(): Promise<number> {
  const json = new TextDecoder().decode(await call(MEMORY));
  return (JSON.parse(json) as { wasmBytes: number }).wasmBytes;
}

interface PhaseLog {
  events: number;
  last?: { done: number; total: number };
  ms: number;
}

/** What one `importPicked()` did; errors are returned (not thrown) so tests can see their class. */
export interface ImportRun {
  result?: { notesAdded: number; notesUpdated: number };
  error?: { name: string; message: string };
  /** Phases in the order they were first reported. */
  phases: string[];
  copy: PhaseLog;
  import: PhaseLog;
  /** Engine memory when the copy reported its last byte. */
  heapAfterCopy?: number;
}

/** Imports the file picked in #apkg and records its progress reports. */
async function importPicked(options?: PackageOptions): Promise<ImportRun> {
  const input = document.getElementById("apkg") as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) {
    throw new Error("no file picked in #apkg");
  }
  const run: ImportRun = { phases: [], copy: { events: 0, ms: 0 }, import: { events: 0, ms: 0 } };
  const started: Record<string, number> = {};
  let heapAfterCopy: Promise<number> | undefined;
  const onProgress = (p: ImportProgress) => {
    const now = performance.now();
    if (!run.phases.includes(p.phase)) {
      run.phases.push(p.phase);
      started[p.phase] = now;
    }
    const log = run[p.phase];
    log.events++;
    log.last = { done: p.done, total: p.total };
    log.ms = Math.round(now - started[p.phase]);
    if (p.phase === "copy" && p.done === p.total) {
      heapAfterCopy = engineMemory();
    }
  };
  try {
    run.result = await importPackage(file, onProgress, undefined, options);
  } catch (e) {
    run.error = e instanceof Error ? { name: e.name, message: e.message } : { name: "unknown", message: String(e) };
  }
  run.heapAfterCopy = await heapAfterCopy?.catch(() => undefined);
  return run;
}

/** Starts `n` imports of the picked file at the same time. */
function importPickedConcurrently(n: number): Promise<ImportRun[]> {
  return Promise.all(Array.from({ length: n }, () => importPicked()));
}

// Engine calls that start threads in rslib (rayon, zstd, std::thread). Tests use them
// to check that the engine's thread pool never runs dry (that would hang the engine).

/** FSRS-6 default parameters (fsrs 6.6.2, DEFAULT_PARAMETERS). */
const FSRS6_DEFAULTS = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483,
  0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];

/** Workload per desired retention for the whole collection (rayon); returns how many retentions it costed. */
async function retentionWorkload(): Promise<number> {
  const req = new GetRetentionWorkloadRequest({ w: FSRS6_DEFAULTS, search: "" });
  return Object.keys(GetRetentionWorkloadResponse.fromBinary(await call("getRetentionWorkload", req.toBinary())).costs).length;
}

/** FSRS parameter optimisation over the whole collection (progress thread, rayon). */
async function computeFsrsParams(): Promise<{ fsrsItems: number; params: number }> {
  const req = new ComputeFsrsParamsRequest({ search: "", currentParams: FSRS6_DEFAULTS, numOfRelearningSteps: 1 });
  const res = ComputeFsrsParamsResponse.fromBinary(await call("computeFsrsParams", req.toBinary()));
  return { fsrsItems: res.fsrsItems, params: res.params.length };
}

/**
 * Exports the collection as a .colpkg to /anki/import/<name> (zstd; multithreaded in
 * stock rslib for collections over 10 MiB), returns the package's size and removes it.
 * rslib closes the collection when it exports it; this reopens it.
 */
async function exportCollection(includeMedia = true, name = "export-test.colpkg"): Promise<number> {
  const path = `/anki/import/${name}`;
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle("import", { create: true }); // rslib does not create it
  await call("exportCollectionPackage", new ExportCollectionPackageRequest({ outPath: path, includeMedia }).toBinary());
  // The collection is closed now: tell storage.ts, so openCollection() opens it again.
  await closeCollection().catch(() => {});
  const file = await (await dir.getFileHandle(name)).getFile();
  await call(FILE_REMOVE, new TextEncoder().encode(path));
  await openCollection();
  return file.size;
}

/** Test helper: runs one of the Worker's own file ops on `path`; "ok" or the error message. */
async function fileOp(method: string, path: string): Promise<string> {
  try {
    await call(method, new TextEncoder().encode(path));
    if (method === FILE_BEGIN) {
      await call(FILE_END);
    }
    return "ok";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Id of the deck with this name (as a string: ids exceed JS's safe integers). */
async function deckIdByName(name: string): Promise<string> {
  return DeckId.fromBinary(await call("getDeckIdByName", new GenericString({ val: name }).toBinary())).did.toString();
}

/** The card on screen, with the page elements that show it. */
let shown: ReviewCard | undefined;
let deckOnScreen: string | undefined;
const cardFrame = () => document.getElementById("card") as HTMLIFrameElement;
const answerRow = () => document.getElementById("answers")!;
const showAnswerButton = () => document.getElementById("show-answer") as HTMLButtonElement;

export interface ShownCard {
  cardId: string;
  questionHtml: string;
  answerHtml: string;
  intervals: [string, string, string, string];
}

/** The spike's card page: the app's card frame document, without night mode. */
async function spikeCardDocument(html: string, css: string, ord = 0): Promise<string> {
  return cardDocument({ html, css, ord, night: false, fontScale: 1, assets: await cardAssets() });
}

// The card page asks for MathJax (pocket-card.js); its media are the spike's own blob URLs.
addEventListener("message", (event: MessageEvent) => {
  if (event.source === cardFrame().contentWindow && (event.data as { pocketCard?: unknown } | null)?.pocketCard === "mathjax") {
    void cardAssets().then((assets) => cardFrame().contentWindow?.postMessage({ pocketMathJax: assets.mathJax }, "*"));
  }
});

/** Shows the next card of the deck (question side) in the iframe; null if nothing is due. */
async function reviewNext(deckId: string): Promise<ShownCard | null> {
  deckOnScreen = deckId;
  const before = shown;
  shown = (await nextCard(BigInt(deckId))) ?? undefined;
  answerRow().replaceChildren();
  if (!shown) {
    cardFrame().srcdoc = await spikeCardDocument("Done for today", "");
    showAnswerButton().disabled = true;
    before?.release();
    return null;
  }
  cardFrame().srcdoc = await spikeCardDocument(shown.questionHtml, shown.css, shown.ord);
  // The card shown before is off screen now: free its pictures.
  before?.release();
  showAnswerButton().disabled = false;
  return { cardId: shown.card.card!.id.toString(), ...pick(shown) };
}

function pick({ questionHtml, answerHtml, intervals }: ReviewCard) {
  return { questionHtml, answerHtml, intervals };
}

/** Shows the answer side and the four answer buttons (each with its interval). */
async function reviewShowAnswer(): Promise<void> {
  if (!shown) {
    throw new Error("no card on screen");
  }
  const card = shown;
  cardFrame().srcdoc = await spikeCardDocument(card.answerHtml, card.css, card.ord);
  const names = ["Again", "Hard", "Good", "Easy"];
  answerRow().replaceChildren(
    ...card.intervals.map((interval, rating) => {
      const b = document.createElement("button");
      b.textContent = `${names[rating]} ${interval}`;
      b.addEventListener("click", () => void reviewAnswer(rating as Rating).catch(reportError));
      return b;
    }),
  );
}

/** Answers the card on screen and shows the next one. */
async function reviewAnswer(rating: Rating): Promise<void> {
  if (!shown) {
    throw new Error("no card on screen");
  }
  // Clear the card and the buttons before waiting: a second tap finds nothing to answer.
  const answered = shown;
  const card: QueuedCard = answered.card;
  shown = undefined;
  answerRow().replaceChildren();
  try {
    await answer(card, rating);
    await reviewNext(deckOnScreen!);
  } finally {
    answered.release();
  }
}

/** Test helper: answers the card on screen twice, at once or one after the other. */
async function reviewAnswerTwice(rating: Rating, concurrent: boolean): Promise<void> {
  const card = shown?.card;
  if (!card) {
    throw new Error("no card on screen");
  }
  if (concurrent) {
    await Promise.all([answer(card, rating), answer(card, rating)]);
  } else {
    await answer(card, rating);
    await answer(card, rating);
  }
}

async function reviewCounts(deckId: string) {
  return deckCounts(BigInt(deckId));
}

/** Retries the last `startSession()` needed (its open failed with a busy or slow engine). */
let retries = 0;

/** Takes the engine for this page and opens the collection (see engine/session.ts). */
function startSession(options: Omit<SessionOptions, "onRetry" | "locks" | "engine"> = {}): Promise<SessionState> {
  retries = 0;
  return startEngineSession({
    ...options,
    onRetry: (attempt, error) => {
      retries = attempt;
      log.textContent += `engine open retry ${attempt}: ${error.message}\n`;
    },
  });
}

function sessionRetries(): number {
  return retries;
}

/** Terminates the engine Worker without closing the collection (like iOS killing the app). */
function kill(): void {
  closeEngine();
}

const spike = {
  openCollection,
  closeCollection,
  storageUsage,
  addBasicNote,
  searchCount,
  answerFirstGood,
  cardReps,
  seed,
  opfsFiles,
  opfsDir,
  noteCount,
  engineMemory,
  importPicked,
  deckIdByName,
  reviewNext,
  reviewShowAnswer,
  reviewAnswer,
  reviewAnswerTwice,
  reviewCounts,
  importPickedConcurrently,
  retentionWorkload,
  computeFsrsParams,
  exportCollection,
  fileOp,
  kill,
  startSession,
  sessionRetries,
  restartEngine,
};
export type Spike = typeof spike;
declare global {
  interface Window {
    spike: Spike;
  }
}
window.spike = spike;

const log = document.getElementById("log")!;
const errorBox = document.getElementById("error")!;
const statusBox = document.getElementById("status")!;
const importState = document.getElementById("import-state")!;
const deckSelect = document.getElementById("deck") as HTMLSelectElement;
let isolated = window.crossOriginIsolated;
let engineUp = false;

function describeError(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}
let lastError = "";
function reportError(e: unknown): void {
  lastError = describeError(e);
  errorBox.textContent = `last error: ${lastError}`;
  log.textContent += `failed: ${lastError}\n`;
}
window.addEventListener("error", (e) => reportError(e.error ?? e.message));
window.addEventListener("unhandledrejection", (e) => reportError(e.reason));

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
/** Fills the status line: isolation, persistence, storage, engine memory. */
async function refreshStatus(): Promise<void> {
  const lines = [`crossOriginIsolated: ${isolated}`];
  lines.push(`storage persisted: ${await navigator.storage?.persisted?.().catch(() => "?")}`);
  try {
    const { usedBytes, quotaBytes } = await storageUsage();
    lines.push(`storage: ${mb(usedBytes)} of ${mb(quotaBytes)}`);
  } catch {
    lines.push("storage: unknown");
  }
  lines.push(`engine heap: ${engineUp ? mb(await engineMemory().catch(() => 0)) : "not started"}`);
  statusBox.textContent = lines.join("\n");
}

async function refreshDecks(): Promise<void> {
  const names = DeckNames.fromBinary(await call("getDeckNames", new GetDeckNamesRequest({ skipEmptyDefault: true }).toBinary()));
  const previous = deckSelect.value;
  deckSelect.replaceChildren(
    ...names.entries.map((d) => Object.assign(document.createElement("option"), { value: d.id.toString(), textContent: d.name })),
  );
  if (previous) {
    deckSelect.value = previous;
  }
}

/** Opens the collection (once) and marks the engine as running. */
async function ensureOpen(): Promise<void> {
  await openCollection();
  engineUp = true;
}

function button(id: string, run: () => Promise<unknown> | unknown): void {
  document.getElementById(id)?.addEventListener("click", async () => {
    try {
      const out = await run();
      if (out !== undefined) {
        log.textContent += `${id}: ${JSON.stringify(out)}\n`;
      }
    } catch (e) {
      reportError(e);
    }
    void refreshStatus();
  });
}
button("open", async () => {
  await ensureOpen();
  await refreshDecks();
});
button("add", () => addBasicNote("hello"));
button("answer", answerFirstGood);
button("files", opfsFiles);
button("close", closeCollection);
button("kill", () => {
  engineUp = false;
  kill();
});
/** One line about a picked file: name, type, size, first 4 bytes (a zip: 50 4b 03 04), EOCD (50 4b 05 06) in its last 64 KiB. */
async function describePicked(file: File): Promise<string> {
  const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");
  try {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 65557)).arrayBuffer());
    let eocd = false;
    for (let i = tail.length - 22; i >= 0 && !eocd; i--) {
      eocd = tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6;
    }
    return `name=${file.name} type=${file.type || "(none)"} size=${file.size} bytes, head=${hex(head) || "(none)"}, tail ${tail.length} bytes read, EOCD=${eocd}`;
  } catch (e) {
    return `name=${file.name} type=${file.type || "(none)"} size=${file.size} bytes, could not read it: ${describeError(e)}`;
  }
}
button("import", async () => {
  const file = (document.getElementById("apkg") as HTMLInputElement).files?.[0];
  if (!file) {
    throw new Error("pick an .apkg file first");
  }
  await ensureOpen();
  importState.textContent = "importing...";
  const picked = await describePicked(file);
  log.textContent += `picked: ${picked}\n`;
  importState.textContent = `picked: ${picked}`;
  if (file.size === 0) {
    throw new Error("the picked file is empty (0 bytes) \u2014 iOS gave no data");
  }
  const result = await importPackage(
    file,
    (p) => {
      importState.textContent =
        p.phase === "copy"
          ? `picked: ${picked}\ncopy ${p.done} / ${p.total} bytes, ${p.chunks ?? 0} chunks`
          : `${p.phase} ${Math.round((100 * p.done) / Math.max(1, p.total))}%`;
    },
    (json) => {
      log.textContent += `diag: ${json}\n`;
    },
  );
  importState.textContent = `done: ${result.notesAdded} added, ${result.notesUpdated} updated`;
  await refreshDecks();
});
button("study", async () => {
  await ensureOpen();
  if (!deckSelect.value) {
    await refreshDecks();
  }
  if (!deckSelect.value) {
    throw new Error("no deck: import one first");
  }
  const shownCard = await reviewNext(deckSelect.value);
  if (!shownCard) {
    importState.textContent = "nothing due in this deck";
  }
});
button("show-answer", reviewShowAnswer);

// The page needs cross-origin isolation (SharedArrayBuffer) before the engine can start.
void (async () => {
  isolated = await ensureIsolation();
  if (!isolated) {
    reportError(new Error("not cross-origin isolated: the engine cannot start"));
  }
  await refreshStatus();
  setInterval(() => void refreshStatus(), 5000);
})();
