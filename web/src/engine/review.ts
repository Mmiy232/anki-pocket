// Reviewing: fetch the next due card of a deck, render it, answer it.
// License: GNU AGPL, version 3 or later.
//
// One card at a time, the way Anki's own reviewer works: `nextCard` asks the
// scheduler for the first queued card, `answer` reports the rating back.

import { call } from "./client";
import { READ_MEDIA } from "./ops";
import { RenderCardResponse, RenderExistingCardRequest, RenderedTemplateNode } from "./proto/anki/card_rendering_pb";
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

export interface ReviewCard {
  card: QueuedCard;
  /** Question and answer as HTML; the pictures in them are blob URLs (see `releaseMedia`). */
  questionHtml: string;
  answerHtml: string;
  css: string;
  /** What each answer button promises, in Again, Hard, Good, Easy order ("<1m", "10m", "4d", ...). */
  intervals: [string, string, string, string];
}

/** Anki stops counting a card's answer time at one minute. */
const MAX_ANSWER_MILLIS = 60_000;

/** When each shown card appeared, to tell how long its answer took. */
const shownAt = new WeakMap<QueuedCard, number>();

/** Blob URLs made for the card on screen. */
let mediaUrls: string[] = [];

/**
 * The next card of the deck (and everything to show it), or null if nothing is due.
 * Also frees the blob URLs of the card shown before.
 */
export async function nextCard(deckId: bigint): Promise<ReviewCard | null> {
  releaseMedia();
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
  const [questionHtml, answerHtml] = await Promise.all([
    withMedia(nodesToHtml(rendered.questionNodes)),
    withMedia(nodesToHtml(rendered.answerNodes)),
  ]);
  shownAt.set(card, Date.now());
  return {
    card,
    questionHtml,
    answerHtml,
    css: rendered.css,
    intervals: intervals as [string, string, string, string],
  };
}

/** Answers in flight or done, by card: a second call for the same card must not reach the engine. */
const answered = new WeakMap<QueuedCard, Promise<void>>();

/**
 * Answers `card` (a QueuedCard `nextCard` returned): 0 Again, 1 Hard, 2 Good, 3 Easy.
 * A card is answered once: calling again with the same card (a double tap, or a call
 * while the first is still running) sends nothing to the engine and resolves when the
 * first answer has (with its error, if it failed). If the first answer failed the
 * card may be answered again.
 */
export function answer(card: QueuedCard, rating: Rating): Promise<void> {
  const earlier = answered.get(card);
  if (earlier) {
    return earlier;
  }
  const run = answerNow(card, rating);
  answered.set(card, run);
  run.catch(() => answered.delete(card));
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

/** Cards left to study today in the deck (and its subdecks), by kind. */
export async function deckCounts(deckId: bigint): Promise<{ newCount: number; learnCount: number; reviewCount: number }> {
  const queued = await queue(deckId);
  return { newCount: queued.newCount, learnCount: queued.learningCount, reviewCount: queued.reviewCount };
}

/** Frees the blob URLs of the card on screen. `nextCard` does it too. */
export function releaseMedia(): void {
  for (const url of mediaUrls) {
    URL.revokeObjectURL(url);
  }
  mediaUrls = [];
}

/** A whole page for the card's iframe: the card's CSS, the text laid out left to right or right to left by its own script. */
export function cardDocument(html: string, css: string): string {
  return (
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<style>body{margin:0;padding:12px}img{max-width:100%;height:auto}</style>` +
    `<style>${css.replace(/<\/style/gi, "<\\/style")}</style></head>` +
    `<body class="card"><div id="qa" dir="auto">${html}</div></body></html>`
  );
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
 * through the engine Worker. Files that cannot be read keep their name (a broken
 * picture, not a broken card). `[sound:...]` tags are left as they are.
 */
async function withMedia(html: string): Promise<string> {
  const names = new Set<string>();
  for (const m of html.matchAll(SRC)) {
    const name = mediaName(m[2] ?? m[3] ?? m[4]);
    if (name) {
      names.add(name);
    }
  }
  const urls = new Map<string, string>();
  await Promise.all(
    [...names].map(async (name) => {
      try {
        const bytes = await call(READ_MEDIA, new TextEncoder().encode(name));
        const type = MIME[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "";
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
        mediaUrls.push(url);
        urls.set(name, url);
      } catch (e) {
        console.warn(`media ${name} not available:`, e);
      }
    }),
  );
  return html.replace(SRC, (whole, pre: string, dq?: string, sq?: string, bare?: string) => {
    const url = urls.get(mediaName(dq ?? sq ?? bare) ?? "");
    return url ? `${pre}"${url}"` : whole;
  });
}

/** `src=` of an element: double quoted, single quoted or bare. Groups: 1 "src=", 2/3/4 the value. */
const SRC = /(\bsrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

/** The media file a `src` value names, or undefined if it is not a plain media file name. */
function mediaName(src: string | undefined): string | undefined {
  if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("/") || src.startsWith("#")) {
    return undefined;
  }
  try {
    return decodeURIComponent(src);
  } catch {
    return src;
  }
}
