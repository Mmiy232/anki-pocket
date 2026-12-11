// Reviewing: fetch the next due card of a deck, render it, answer it.
// License: GNU AGPL, version 3 or later.
//
// One card at a time, the way Anki's own reviewer works: `nextCard` asks the
// scheduler for the first queued card, `answer` reports the rating back.
// The module keeps no card of its own: each ReviewCard owns the blob URLs of its
// pictures and frees them with `release()`.

import { call } from "./client";
import { READ_MEDIA } from "./ops";
import { RenderCardResponse, RenderExistingCardRequest, RenderedTemplateNode } from "./proto/anki/card_rendering_pb";
import { Card, CardId } from "./proto/anki/cards_pb";
import { DeckId } from "./proto/anki/decks_pb";
import { StringList } from "./proto/anki/generic_pb";
import {
  CardAnswer,
  CardAnswer_Rating,
  GetQueuedCardsRequest,
  QueuedCards,
  QueuedCards_QueuedCard,
  type SchedulingState,
} from "./proto/anki/scheduler_pb";

export type QueuedCard = QueuedCards_QueuedCard;
export type Rating = 0 | 1 | 2 | 3;

/** Cards left to study today in a deck (and its subdecks), by kind. */
export interface DeckCounts {
  newCount: number;
  learnCount: number;
  reviewCount: number;
}

export interface ReviewCard {
  card: QueuedCard;
  /**
   * Question and answer as HTML. Their pictures are blob URLs, valid until `release()`;
   * a picture whose file is missing has the `src` MISSING_MEDIA_SRC.
   */
  questionHtml: string;
  answerHtml: string;
  css: string;
  /** The card's template number (0 for Card 1). */
  ord: number;
  /** What each answer button promises, in Again, Hard, Good, Easy order ("<1m", "10m", "4d", ...). */
  intervals: [string, string, string, string];
  /** The deck's counts with this card still to study (it is one of them). */
  counts: DeckCounts;
  /**
   * The card's media by the blob URL in its HTML. A page of another origin cannot load
   * those URLs (the sandboxed card frame): it gets the Blobs (card-frame.ts).
   */
  media: ReadonlyMap<string, Blob>;
  /** Frees the blob URLs of the card's pictures. Call it once the card is off screen. */
  release(): void;
}

/** The `src` given to a picture whose media file cannot be read: no network, shows nothing in the card frame. */
export const MISSING_MEDIA_SRC = "data:,missing";

/** Anki stops counting a card's answer time at one minute. */
const MAX_ANSWER_MILLIS = 60_000;

/** When each shown card appeared, to tell how long its answer took. */
const shownAt = new WeakMap<QueuedCard, number>();

/**
 * The next card of the deck (and everything to show it), or null if nothing is due.
 * The caller frees its pictures with `release()` when it no longer shows it.
 */
export async function nextCard(deckId: bigint): Promise<ReviewCard | null> {
  const queued = await queue(deckId);
  const card = queued.cards[0];
  if (!card?.card || !card.states) {
    return null;
  }
  const rendered = RenderCardResponse.fromBinary(
    await call("renderExistingCard", new RenderExistingCardRequest({ cardId: card.card.id }).toBinary()),
  );
  // Anki's translations wrap each number in invisible bidi marks ("<\u20681\u2069m"); a
  // label is shown as one run of text, so they are dropped.
  const intervals = StringList.fromBinary(await call("describeNextStates", card.states.toBinary())).vals.map((s) =>
    s.replace(/[\u2066-\u2069\u200e\u200f]/g, ""),
  );
  if (intervals.length !== 4) {
    throw new Error(`describeNextStates returned ${intervals.length} labels, expected 4`);
  }
  const urls = new Map<string, Blob>();
  const release = () => {
    for (const url of urls.keys()) {
      URL.revokeObjectURL(url);
    }
    urls.clear();
  };
  try {
    const media = new Map<string, Promise<string | undefined>>();
    const [questionHtml, answerHtml] = await Promise.all([
      withMedia(nodesToHtml(rendered.questionNodes), media, urls),
      withMedia(nodesToHtml(rendered.answerNodes), media, urls),
    ]);
    shownAt.set(card, Date.now());
    return {
      card,
      questionHtml,
      answerHtml,
      css: rendered.css,
      ord: card.card.templateIdx,
      intervals: intervals as [string, string, string, string],
      counts: { newCount: queued.newCount, learnCount: queued.learningCount, reviewCount: queued.reviewCount },
      media: urls,
      release,
    };
  } catch (e) {
    release();
    throw e;
  }
}

/** Answers in flight or done, by card: a second call for the same card must not reach the engine. */
const answered = new WeakMap<QueuedCard, Promise<void>>();

/** Cards whose answer failed: the engine may have saved it all the same (see `answerNow`). */
const failedBefore = new WeakSet<QueuedCard>();

/**
 * Answers `card` (a QueuedCard `nextCard` returned): 0 Again, 1 Hard, 2 Good, 3 Easy.
 * A card is answered once: calling again with the same card (a double tap, or a call
 * while the first is still running) sends nothing to the engine and resolves when the
 * first answer has (with its error, if it failed). If the first answer failed the
 * card may be answered again; if that failed answer was saved after all (the engine
 * saved it, then the call timed out), the new call resolves without sending it again.
 */
export function answer(card: QueuedCard, rating: Rating): Promise<void> {
  const earlier = answered.get(card);
  if (earlier) {
    return earlier;
  }
  const run = answerNow(card, rating);
  answered.set(card, run);
  run.catch(() => {
    answered.delete(card);
    failedBefore.add(card);
  });
  return run;
}

async function answerNow(card: QueuedCard, rating: Rating): Promise<void> {
  const states = card.states;
  if (!card.card || !states) {
    throw new Error("card has no scheduling states");
  }
  const next: Record<Rating, SchedulingState | undefined> = {
    0: states.again,
    1: states.hard,
    2: states.good,
    3: states.easy,
  };
  // A failed answer may have reached the engine and been saved before the call failed
  // (a timeout stops the engine after the fact). Sending it again would be refused
  // (the card changed since it was queued) or count twice: only send if it was not saved.
  if (failedBefore.has(card) && (await answeredSince(card.card))) {
    return;
  }
  const now = Date.now();
  const taken = Math.min(Math.max(now - (shownAt.get(card) ?? now), 0), MAX_ANSWER_MILLIS);
  const request = new CardAnswer({
    cardId: card.card.id,
    currentState: states.current,
    newState: next[rating],
    rating: [CardAnswer_Rating.AGAIN, CardAnswer_Rating.HARD, CardAnswer_Rating.GOOD, CardAnswer_Rating.EASY][rating],
    answeredAtMillis: BigInt(now),
    millisecondsTaken: taken,
  });
  await call("answerCard", request.toBinary());
}

/** The card was answered since `queued` (its state when it was queued) was read: its reps went up. */
async function answeredSince(queued: Card): Promise<boolean> {
  const now = Card.fromBinary(await call("getCard", new CardId({ cid: queued.id }).toBinary()));
  return now.reps > queued.reps;
}

/** Cards left to study today in the deck (and its subdecks), by kind. */
export async function deckCounts(deckId: bigint): Promise<DeckCounts> {
  const queued = await queue(deckId);
  return { newCount: queued.newCount, learnCount: queued.learningCount, reviewCount: queued.reviewCount };
}

/** Makes `deckId` the current deck and returns its first queued card with the counts. */
async function queue(deckId: bigint): Promise<QueuedCards> {
  await call("setCurrentDeck", new DeckId({ did: deckId }).toBinary());
  return QueuedCards.fromBinary(await call("getQueuedCards", new GetQueuedCardsRequest({ fetchLimit: 1 }).toBinary()));
}

/** Joins the rendered parts of a card side. (With full rendering all nodes are plain text.) */
function nodesToHtml(nodes: RenderedTemplateNode[]): string {
  return nodes
    .map((n) => (n.value.case === "text" ? n.value.value : n.value.case === "replacement" ? n.value.value.currentText : ""))
    .join("");
}

const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
};

/**
 * Replaces `src="name"` of the card's pictures with blob URLs of the media file, read
 * through the engine Worker; each file is read once per card (`media`, shared by the
 * question and the answer) and its URL added to `urls`. A file that cannot be read
 * gets MISSING_MEDIA_SRC (a missing picture, not a broken card). `[sound:...]` tags
 * are left as they are.
 */
async function withMedia(
  html: string,
  media: Map<string, Promise<string | undefined>>,
  urls: Map<string, Blob>,
): Promise<string> {
  const names = new Set<string>();
  for (const m of html.matchAll(SRC)) {
    const name = mediaFileName(m[2] ?? m[3] ?? m[4]);
    if (name) {
      names.add(name);
    }
  }
  for (const name of names) {
    if (!media.has(name)) {
      media.set(name, blobUrl(name, urls));
    }
  }
  const found = new Map<string, string | undefined>();
  await Promise.all([...names].map(async (name) => found.set(name, await media.get(name))));
  return html.replace(SRC, (whole, pre: string, dq?: string, sq?: string, bare?: string) => {
    const name = mediaFileName(dq ?? sq ?? bare);
    if (!name) {
      return whole;
    }
    return `${pre}"${found.get(name) ?? MISSING_MEDIA_SRC}"`;
  });
}

/** A blob URL of the media file `name` (added to `urls`), or undefined if it cannot be read. */
async function blobUrl(name: string, urls: Map<string, Blob>): Promise<string | undefined> {
  try {
    const bytes = await call(READ_MEDIA, new TextEncoder().encode(name));
    const type = MIME[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "";
    const blob = new Blob([bytes as BlobPart], { type });
    const url = URL.createObjectURL(blob);
    urls.set(url, blob);
    return url;
  } catch (e) {
    console.warn(`media ${name} not available:`, e);
    return undefined;
  }
}

/** `src=` of an element: double quoted, single quoted or bare. Groups: 1 "src=", 2/3/4 the value. */
const SRC = /(\bsrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

/**
 * The media file a `src` value of a card's HTML names, or undefined if it is not a
 * plain media file name (a URL, an absolute path, a fragment). The value is HTML, so
 * its entities are decoded first (`a &amp; b.jpg` is "a & b.jpg"), then its percent
 * escapes, as a browser would before asking Anki's media server for the file.
 */
export function mediaFileName(src: string | undefined): string | undefined {
  const value = decodeEntities(src ?? "");
  if (!value || /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("/") || value.startsWith("#")) {
    return undefined;
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

/** Decodes numeric entities and the named ones a file name can hold in Anki's HTML. */
function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec?: string, hex?: string, name?: string) => {
    if (name !== undefined) {
      return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
    }
    const code = dec !== undefined ? Number(dec) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}
