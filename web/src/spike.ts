// Bare engine spike page: each button runs one engine step and logs it. Playwright
// tests call the same steps through `window.spike`.
// License: GNU AGPL, version 3 or later.

import { call, closeEngine } from "./engine/client";
import { closeCollection, openCollection, storageUsage } from "./engine/storage";
import { Card, CardId } from "./engine/proto/anki/cards_pb";
import { String as GenericString } from "./engine/proto/anki/generic_pb";
import { AddNoteRequest, AddNoteResponse, AddNotesRequest, AddNotesResponse, Note } from "./engine/proto/anki/notes_pb";
import { NotetypeId } from "./engine/proto/anki/notetypes_pb";
import { CardAnswer, CardAnswer_Rating, GetQueuedCardsRequest, QueuedCards } from "./engine/proto/anki/scheduler_pb";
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

/** Answers the first queued card of the current deck Good; returns its id. */
async function answerFirstGood(): Promise<string> {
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
    answeredAtMillis: BigInt(Date.now()),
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
  kill,
};
(window as unknown as { spike: typeof spike }).spike = spike;

const log = document.getElementById("log")!;
function button(id: string, run: () => Promise<unknown> | unknown): void {
  document.getElementById(id)?.addEventListener("click", async () => {
    try {
      log.textContent += `${id}: ${JSON.stringify(await run())}\n`;
    } catch (e) {
      log.textContent += `${id} failed: ${e instanceof Error ? e.message : String(e)}\n`;
    }
  });
}
button("open", openCollection);
button("add", () => addBasicNote("hello"));
button("answer", answerFirstGood);
button("files", opfsFiles);
button("close", closeCollection);
button("kill", kill);
