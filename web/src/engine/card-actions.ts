// What the Study screen's menu and Undo button do to a card: Anki's own operations,
// each one undoable step in the engine (as in Anki's reviewer) — but only if it changed
// something: the engine keeps no undo step for an operation that changed nothing, so
// each change returns how many cards or notes it changed.
// License: GNU AGPL, version 3 or later.

import { call } from "./client";
import { CardId, SetFlagRequest } from "./proto/anki/cards_pb";
import { OpChangesAfterUndo, OpChangesWithCount, UndoStatus } from "./proto/anki/collection_pb";
import { Note, NoteId } from "./proto/anki/notes_pb";
import { BuryOrSuspendCardsRequest, BuryOrSuspendCardsRequest_Mode } from "./proto/anki/scheduler_pb";
import { CardStatsResponse } from "./proto/anki/stats_pb";
import { NoteIdsAndTagsRequest } from "./proto/anki/tags_pb";

/** A card's flag: 0 none, 1 red, 2 orange, 3 green, 4 blue, 5 pink, 6 turquoise, 7 purple. */
export type Flag = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** Bury or suspend the card itself, or every card of its note. */
export type Scope = "card" | "note";

/** The tag Anki's "Mark Note" adds and removes. */
export const MARKED_TAG = "marked";

/** The name of what Undo would undo ("Answer Card", "Bury", ...), or null if nothing can be undone. */
export async function canUndo(): Promise<string | null> {
  const status = UndoStatus.fromBinary(await call("getUndoStatus"));
  return status.undo || null;
}

/** Undoes the collection's last change; returns its name, or null (and does nothing) if there is none. */
export async function undo(): Promise<string | null> {
  if ((await canUndo()) === null) {
    return null;
  }
  const result = OpChangesAfterUndo.fromBinary(await call("undo"));
  return result.operation;
}

/** Sets the card's flag (0 clears it); returns how many cards changed (0: it had that flag). */
export async function setFlag(cardId: bigint, flag: Flag): Promise<number> {
  return counted(await call("setFlag", new SetFlagRequest({ cardIds: [cardId], flag }).toBinary()));
}

function counted(output: Uint8Array): number {
  return OpChangesWithCount.fromBinary(output).count;
}

/** The note has the tag "marked" (as Anki compares tags: case-insensitively). */
export async function isMarked(noteId: bigint): Promise<boolean> {
  const note = Note.fromBinary(await call("getNote", new NoteId({ nid: noteId }).toBinary()));
  return note.tags.some((tag) => tag.toLowerCase() === MARKED_TAG);
}

/** Marks the note if it is not marked, else unmarks it (Anki's "Toggle Mark"); returns whether it is marked now. */
export async function toggleMark(noteId: bigint): Promise<boolean> {
  const marked = !(await isMarked(noteId));
  await setMarked(noteId, marked);
  return marked;
}

/**
 * Marks (adds the tag "marked") or unmarks the note; returns how many notes changed
 * (0: it was so already). Doing it twice changes nothing more.
 */
export async function setMarked(noteId: bigint, marked: boolean): Promise<number> {
  const request = new NoteIdsAndTagsRequest({ noteIds: [noteId], tags: MARKED_TAG }).toBinary();
  return counted(await call(marked ? "addNoteTags" : "removeNoteTags", request));
}

/**
 * Buries cards until tomorrow: `ids` are card ids (scope "card") or note ids (scope
 * "note": all their cards). Returns how many cards changed.
 */
export async function bury(ids: bigint[], scope: Scope): Promise<number> {
  return buryOrSuspend(ids, scope, BuryOrSuspendCardsRequest_Mode.BURY_USER);
}

/** Suspends cards (out of study until unsuspended): `ids` as for `bury`. Returns how many cards changed. */
export async function suspend(ids: bigint[], scope: Scope): Promise<number> {
  return buryOrSuspend(ids, scope, BuryOrSuspendCardsRequest_Mode.SUSPEND);
}

async function buryOrSuspend(ids: bigint[], scope: Scope, mode: BuryOrSuspendCardsRequest_Mode): Promise<number> {
  const request = new BuryOrSuspendCardsRequest(scope === "card" ? { cardIds: ids, mode } : { noteIds: ids, mode });
  return counted(await call("buryOrSuspendCards", request.toBinary()));
}

/** Anki's card info: added, reviews, lapses, intervals, the review log... */
export async function cardInfo(cardId: bigint): Promise<CardStatsResponse> {
  return CardStatsResponse.fromBinary(await call("cardStats", new CardId({ cid: cardId }).toBinary()));
}
