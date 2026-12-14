// Making and editing cards: note types, notes, tags and pictures, all through the
// engine's own methods (undoable where rslib makes them undoable; no SQL of ours).
// License: GNU AGPL, version 3 or later.

import { call } from "./client";
import { OpChangesWithCount } from "./proto/anki/collection_pb";
import { Empty, String as StringMessage, StringList } from "./proto/anki/generic_pb";
import { AddMediaFileRequest } from "./proto/anki/media_pb";
import {
  AddNoteRequest,
  AddNoteResponse,
  DeckAndNotetype,
  DefaultsForAddingRequest,
  Note,
  NoteFieldsCheckResponse,
  NoteFieldsCheckResponse_State,
  NoteId,
  RemoveNotesRequest,
  UpdateNotesRequest,
} from "./proto/anki/notes_pb";
import { Notetype, Notetype_Config_Kind, NotetypeId, NotetypeUseCounts } from "./proto/anki/notetypes_pb";
import { CompleteTagRequest, CompleteTagResponse } from "./proto/anki/tags_pb";

/** A note type with the names of its fields (in order). */
export interface NotetypeInfo {
  id: bigint;
  name: string;
  fields: string[];
  isCloze: boolean;
}

/** The note types of the collection, in the engine's order (by name). */
export async function listNotetypes(): Promise<NotetypeInfo[]> {
  const counts = NotetypeUseCounts.fromBinary(await call("getNotetypeNamesAndCounts", new Empty().toBinary()));
  const result: NotetypeInfo[] = [];
  for (const entry of counts.entries) {
    const notetype = Notetype.fromBinary(await call("getNotetype", new NotetypeId({ ntid: entry.id }).toBinary()));
    result.push({
      id: entry.id,
      name: entry.name,
      fields: notetype.fields.map((field) => field.name),
      isCloze: notetype.config?.kind === Notetype_Config_Kind.CLOZE,
    });
  }
  return result;
}

/**
 * The note type and deck the Add screen starts with (the ones used last, or the
 * engine's defaults). `homeDeckId`: the deck being studied, if any, to start in.
 */
export async function addingDefaults(homeDeckId?: bigint): Promise<{ notetypeId: bigint; deckId: bigint }> {
  const request = new DefaultsForAddingRequest({ homeDeckOfCurrentReviewCard: homeDeckId ?? 0n });
  const result = DeckAndNotetype.fromBinary(await call("defaultsForAdding", request.toBinary()));
  return { notetypeId: result.notetypeId, deckId: result.deckId };
}

/** A note not saved yet. */
export interface NoteDraft {
  notetypeId: bigint;
  deckId: bigint;
  fields: string[];
  tags: string[];
}

/** What the engine says about a draft before saving. */
export type DraftCheck = "ok" | "empty" | "duplicate" | "missingCloze" | "notetypeNotCloze" | "fieldNotCloze";

const CHECK_STATES: Record<NoteFieldsCheckResponse_State, DraftCheck> = {
  [NoteFieldsCheckResponse_State.NORMAL]: "ok",
  [NoteFieldsCheckResponse_State.EMPTY]: "empty",
  [NoteFieldsCheckResponse_State.DUPLICATE]: "duplicate",
  [NoteFieldsCheckResponse_State.MISSING_CLOZE]: "missingCloze",
  [NoteFieldsCheckResponse_State.NOTETYPE_NOT_CLOZE]: "notetypeNotCloze",
  [NoteFieldsCheckResponse_State.FIELD_NOT_CLOZE]: "fieldNotCloze",
};

/** Maps the engine's `noteFieldsCheck` state to a name; a state this app does not know is an error. */
export function draftCheckFromState(state: NoteFieldsCheckResponse_State): DraftCheck {
  const check = CHECK_STATES[state];
  if (check === undefined) {
    throw new Error(`unknown noteFieldsCheck state ${state}`);
  }
  return check;
}

async function newNote(draft: NoteDraft): Promise<Note> {
  const note = Note.fromBinary(await call("newNote", new NotetypeId({ ntid: draft.notetypeId }).toBinary()));
  note.fields = draft.fields.slice();
  note.tags = draft.tags.slice();
  return note;
}

/** Whether the draft can be saved as it is (the engine's own check: empty, duplicate first field, cloze rules). */
export async function checkDraft(draft: NoteDraft): Promise<DraftCheck> {
  const note = await newNote(draft);
  const response = NoteFieldsCheckResponse.fromBinary(await call("noteFieldsCheck", note.toBinary()));
  return draftCheckFromState(response.state);
}

/** Adds the note to the deck; `cardCount` is how many cards it made. */
export async function addNote(draft: NoteDraft): Promise<{ noteId: bigint; cardCount: number }> {
  const note = await newNote(draft);
  const request = new AddNoteRequest({ note, deckId: draft.deckId });
  const response = AddNoteResponse.fromBinary(await call("addNote", request.toBinary()));
  return { noteId: response.noteId, cardCount: response.changes?.count ?? 0 };
}

/** A saved note. */
export interface LoadedNote {
  noteId: bigint;
  notetypeId: bigint;
  fields: string[];
  tags: string[];
}

/** Reads a note. */
export async function loadNote(noteId: bigint): Promise<LoadedNote> {
  const note = Note.fromBinary(await call("getNote", new NoteId({ nid: noteId }).toBinary()));
  return { noteId: note.id, notetypeId: note.notetypeId, fields: note.fields.slice(), tags: note.tags.slice() };
}

/** Saves new fields and tags of a note (one undo step; cards are made or removed as the note type says). */
export async function saveNote(noteId: bigint, fields: string[], tags: string[]): Promise<void> {
  const note = Note.fromBinary(await call("getNote", new NoteId({ nid: noteId }).toBinary()));
  note.fields = fields.slice();
  note.tags = tags.slice();
  await call("updateNotes", new UpdateNotesRequest({ notes: [note], skipUndoEntry: false }).toBinary());
}

/** Deletes notes with all their cards; returns how many cards were removed. */
export async function deleteNotes(noteIds: bigint[]): Promise<number> {
  const result = OpChangesWithCount.fromBinary(await call("removeNotes", new RemoveNotesRequest({ noteIds }).toBinary()));
  return result.count;
}

/** Every tag of the collection. */
export async function allTags(): Promise<string[]> {
  return StringList.fromBinary(await call("allTags", new Empty().toBinary())).vals;
}

/** Tags that start with `prefix` (the engine completes `::` paths too), at most `limit`. */
export async function completeTags(prefix: string, limit = 10): Promise<string[]> {
  const request = new CompleteTagRequest({ input: prefix, matchLimit: limit });
  return CompleteTagResponse.fromBinary(await call("completeTag", request.toBinary())).tags;
}

/** The largest picture `addImage` takes (20 MB). */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** The picture is bigger than `MAX_IMAGE_BYTES`. */
export class MediaTooLargeError extends Error {
  constructor(readonly size: number) {
    super(`The picture is ${(size / 1024 / 1024).toFixed(1)} MB; the limit is 20 MB.`);
    this.name = "MediaTooLargeError";
  }
}

/**
 * Stores a picture in the collection's media and returns the name it got (the engine
 * keeps one file per content, so the same picture twice has one name).
 */
export async function addImage(file: Blob, preferredName: string): Promise<string> {
  if (file.size > MAX_IMAGE_BYTES) {
    throw new MediaTooLargeError(file.size);
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const key = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("collection.media", {create:true});
  let desiredName = preferredName || "image";
  try {
    const previous = localStorage.getItem("media:" + key);
    if (previous && (await (await dir.getFileHandle(previous)).getFile()).size === data.length) desiredName = previous;
  } catch { /* A restore can invalidate the name. Anki compares bytes on collision. */ }
  const request = new AddMediaFileRequest({ desiredName, data });
  const name = StringMessage.fromBinary(await call("addMediaFile", request.toBinary())).val;
  try { localStorage.setItem("media:" + key, name); } catch { /* optional cache */ }
  return name;
}
import {SearchRequest,SearchResponse} from './proto/anki/search_pb'
export async function searchNotes(search:string){
 return SearchResponse.fromBinary(await call("searchNotes",new SearchRequest({search}).toBinary())).ids
}
