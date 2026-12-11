// Reviewing: fetch the next due card of a deck, render it, answer it.
// License: GNU AGPL, version 3 or later.
//
// One card at a time, the way Anki's own reviewer works: `nextCard` asks the
// scheduler for the first queued card, `answer` reports the rating back.
// The module keeps no card of its own: each ReviewCard owns the blob URLs of its
// pictures and sounds and frees them with `release()`.
//
// Rendering follows Anki's Python side (pylib template.py): the engine renders the
// card partially, the question's sound tags become references ("[anki:play:q:0]",
// ExtractAvTags), the answer's {{FrontSide}} gets that question text, then the
// answer's tags are extracted too. Each reference becomes a play button (Anki's
// replay button) and each sound file a blob URL the app plays (Study.svelte).

import { call } from "./client";
import { READ_MEDIA } from "./ops";
import {
  ExtractAvTagsRequest,
  ExtractAvTagsResponse,
  RenderCardResponse,
  RenderExistingCardRequest,
  RenderedTemplateNode,
  type AVTag,
} from "./proto/anki/card_rendering_pb";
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

/**
 * A sound (or video) of a card side, `[sound:file]`, with a blob URL of its file (valid
 * until the card's `release()`; undefined if the file cannot be read), or a text to
 * speech tag, which the app does not speak (it is left out).
 */
export type AvTag = { kind: "sound"; file: string; url: string | undefined } | { kind: "tts"; text: string };

export interface ReviewCard {
  card: QueuedCard;
  /**
   * Question and answer as HTML. Their pictures are blob URLs, valid until `release()`;
   * a picture whose file is missing has the `src` MISSING_MEDIA_SRC. Each sound is a play
   * button (`data-pocket-play="q:0"`: the first sound of the question, see `withPlayButtons`).
   */
  questionHtml: string;
  answerHtml: string;
  /** The question's sounds and TTS tags, in order (the "q:N" of the play buttons). */
  questionAv: AvTag[];
  /** The answer's own (the "a:N"); the question's, in its {{FrontSide}}, keep their "q:N". */
  answerAv: AvTag[];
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
  /** Frees the blob URLs of the card's pictures and sounds. Call it once the card is off screen. */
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
  // Partial: {{FrontSide}} is left to fill in (with the question's sound references), as Anki's Python does.
  const rendered = RenderCardResponse.fromBinary(
    await call(
      "renderExistingCard",
      new RenderExistingCardRequest({ cardId: card.card.id, partialRender: true }).toBinary(),
    ),
  );
  const question = await extractAvTags(nodesToHtml(rendered.questionNodes), true);
  const answer = await extractAvTags(nodesToHtml(rendered.answerNodes, question.text), false);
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
    const [questionAv, answerAv] = await Promise.all([
      avTags(question.avTags, media, urls),
      avTags(answer.avTags, media, urls),
    ]);
    const [questionHtml, answerHtml] = await Promise.all([
      withMedia(withPlayButtons(question.text, "q", questionAv), media, urls),
      withMedia(withPlayButtons(answer.text, "a", answerAv, questionAv), media, urls),
    ]);
    shownAt.set(card, Date.now());
    return {
      card,
      questionHtml,
      answerHtml,
      questionAv,
      answerAv,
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

/**
 * Joins the parts of a partially rendered card side. A field the engine left to the
 * caller keeps its text as rendered so far (its other filters are add-ons' in Anki,
 * which this app has none of); {{FrontSide}} gets `frontSide`.
 */
function nodesToHtml(nodes: RenderedTemplateNode[], frontSide = ""): string {
  return nodes
    .map((n) => {
      if (n.value.case === "text") {
        return n.value.value;
      }
      if (n.value.case === "replacement") {
        return n.value.value.fieldName === "FrontSide" ? frontSide : n.value.value.currentText;
      }
      return "";
    })
    .join("");
}

/** A card side's text with its sound and TTS tags made references ("[anki:play:q:0]"), and the tags. */
async function extractAvTags(text: string, questionSide: boolean): Promise<ExtractAvTagsResponse> {
  return ExtractAvTagsResponse.fromBinary(
    await call("extractAvTags", new ExtractAvTagsRequest({ text, questionSide }).toBinary()),
  );
}

/** The engine's tags as AvTags: each sound file read once per card (`media`) into a blob URL in `urls`. */
async function avTags(
  tags: AVTag[],
  media: Map<string, Promise<string | undefined>>,
  urls: Map<string, Blob>,
): Promise<AvTag[]> {
  return Promise.all(
    tags.map(async (tag): Promise<AvTag> => {
      if (tag.value.case === "soundOrVideo") {
        const file = tag.value.value;
        // A file of the collection's media folder; a URL or a path is not one (and no network).
        if (!file || /^[a-z][a-z0-9+.-]*:/i.test(file) || file.startsWith("/")) {
          return { kind: "sound", file, url: undefined };
        }
        if (!media.has(file)) {
          media.set(file, blobUrl(file, urls));
        }
        return { kind: "sound", file, url: await media.get(file) };
      }
      return { kind: "tts", text: tag.value.case === "tts" ? tag.value.value.fieldText : "" };
    }),
  );
}

/** Anki's references to a side's sounds: "[anki:play:q:0]" is the question's first. */
const AV_REF = /\[anki:play:([qa]):(\d+)\]/g;

/** Anki's replay button (aqt/sound.py), as a button: pocket-card.js tells the app to play "q:0". */
function playButton(ref: string): string {
  return (
    `<button type="button" class="replay-button soundLink" data-pocket-play="${ref}" aria-label="Play sound">` +
    `<svg class="playImage" viewBox="0 0 64 64" version="1.1" aria-hidden="true"><circle cx="32" cy="32" r="29" />` +
    `<path d="M56.502,32.301l-37.502,20.101l0.329,-40.804l37.173,20.703Z" /></svg></button>`
  );
}

/**
 * `text` of the card side `side` with each reference to a sound made a play button
 * (`data-pocket-play="q:0"`), and each reference to a TTS tag, or to nothing, left out.
 * `tags` are the side's own; the answer's {{FrontSide}} refers to `questionTags` ("q:N").
 */
export function withPlayButtons(text: string, side: "q" | "a", tags: AvTag[], questionTags: AvTag[] = []): string {
  return text.replace(AV_REF, (_whole, refSide: string, index: string) => {
    const list = refSide === side ? tags : refSide === "q" ? questionTags : [];
    return list[Number(index)]?.kind === "sound" ? playButton(`${refSide}:${index}`) : "";
  });
}

const MIME: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  wav: "audio/wav",
  flac: "audio/flac",
  webm: "video/webm",
  mp4: "video/mp4",
  mov: "video/quicktime",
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
 * Replaces the `src` of the card's pictures (and <audio>, <video>, <source>) with blob
 * URLs of the media file, read through the engine Worker; each file is read once per
 * card (`media`, shared by the question and the answer) and its URL added to `urls`. A
 * file that cannot be read gets MISSING_MEDIA_SRC (a missing picture, not a broken card).
 * Only those tags' `src` attributes change (see `rewriteMediaSrc`).
 */
async function withMedia(
  html: string,
  media: Map<string, Promise<string | undefined>>,
  urls: Map<string, Blob>,
): Promise<string> {
  const names = new Set<string>();
  rewriteMediaSrc(html, (value) => {
    const name = mediaFileName(value);
    if (name) {
      names.add(name);
    }
    return undefined;
  });
  for (const name of names) {
    if (!media.has(name)) {
      media.set(name, blobUrl(name, urls));
    }
  }
  const found = new Map<string, string | undefined>();
  await Promise.all([...names].map(async (name) => found.set(name, await media.get(name))));
  return rewriteMediaSrc(html, (value) => {
    const name = mediaFileName(value);
    return name ? (found.get(name) ?? MISSING_MEDIA_SRC) : undefined;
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

/** Elements whose `src` loads a media file of the card. */
const MEDIA_ELEMENTS = new Set(["img", "audio", "video", "source"]);

/** Elements whose content is text, not tags, up to their end tag (HTML's raw text and RCDATA elements). */
const TEXT_ELEMENTS = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript"]);

/**
 * `html` with the `src` attribute of each <img>, <audio>, <video> and <source> replaced
 * by `rewrite(value)` (written in double quotes), or kept where `rewrite` gives
 * undefined. `value` is the attribute as written (entities not decoded). Tags are read
 * as a browser reads them (an attribute's quotes, a ">" inside them); nothing else
 * changes: not text that merely says src=, not comments, not what is inside <script>,
 * <style>, <textarea>... (their content is text), not other elements or attributes.
 */
export function rewriteMediaSrc(html: string, rewrite: (value: string) => string | undefined): string {
  let out = "";
  let copied = 0;
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) {
      break;
    }
    if (html.startsWith("<!--", open)) {
      const close = html.indexOf("-->", open + 4);
      at = close < 0 ? html.length : close + 3;
      continue;
    }
    const name = /^<([a-z][^\s/>]*)/i.exec(html.slice(open, open + 64))?.[1]?.toLowerCase();
    if (!name) {
      at = open + 1;
      continue;
    }
    const tag = readTag(html, open + 1 + name.length);
    if (MEDIA_ELEMENTS.has(name)) {
      const src = tag.attributes.find((a) => a.name === "src");
      const value = src ? rewrite(html.slice(src.valueStart, src.valueEnd)) : undefined;
      if (src && value !== undefined) {
        out += `${html.slice(copied, src.rawStart)}"${value}"`;
        copied = src.rawEnd;
      }
    }
    at = tag.end;
    if (TEXT_ELEMENTS.has(name)) {
      const end = new RegExp(`</${name}(?=[\\s/>]|$)`, "i").exec(html.slice(at));
      at = end ? at + end.index : html.length;
    }
  }
  return out + html.slice(copied);
}

interface TagAttribute {
  /** Lower case. */
  name: string;
  /** The value without its quotes. */
  valueStart: number;
  valueEnd: number;
  /** The value with its quotes (where a new value goes). */
  rawStart: number;
  rawEnd: number;
}

/**
 * The attributes of the start tag whose name ends before `from`, and the index after
 * its ">", read as HTML's tokenizer does: an attribute name runs to a space, "/", ">"
 * or "="; a value is quoted ("..." or '...') or runs to a space or ">"; quotes count
 * only at the start of a value. Only the first attribute of a name counts (as in HTML).
 */
function readTag(html: string, from: number): { end: number; attributes: TagAttribute[] } {
  const attributes: TagAttribute[] = [];
  const space = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";
  let i = from;
  for (;;) {
    while (i < html.length && (space(html[i]) || html[i] === "/")) {
      i++;
    }
    if (i >= html.length) {
      return { end: html.length, attributes };
    }
    if (html[i] === ">") {
      return { end: i + 1, attributes };
    }
    const nameStart = i;
    i++; // the first character is part of the name, even "="
    while (i < html.length && !space(html[i]) && html[i] !== "/" && html[i] !== ">" && html[i] !== "=") {
      i++;
    }
    const name = html.slice(nameStart, i).toLowerCase();
    let j = i;
    while (space(html[j])) {
      j++;
    }
    if (html[j] !== "=") {
      i = j;
      continue;
    }
    j++;
    while (space(html[j])) {
      j++;
    }
    const quote = html[j] === '"' || html[j] === "'" ? html[j] : undefined;
    let valueStart: number;
    let valueEnd: number;
    let rawEnd: number;
    if (quote) {
      valueStart = j + 1;
      const close = html.indexOf(quote, valueStart);
      valueEnd = close < 0 ? html.length : close;
      rawEnd = close < 0 ? html.length : close + 1;
    } else {
      valueStart = j;
      let k = j;
      while (k < html.length && !space(html[k]) && html[k] !== ">") {
        k++;
      }
      valueEnd = k;
      rawEnd = k;
    }
    if (!attributes.some((a) => a.name === name)) {
      attributes.push({ name, valueStart, valueEnd, rawStart: j, rawEnd });
    }
    i = rawEnd;
  }
}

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
