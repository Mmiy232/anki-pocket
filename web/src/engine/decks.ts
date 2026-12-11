// The deck list: the deck tree with today's counts, collapsing parents, and the
// "studied today" line.
// License: GNU AGPL, version 3 or later.

import { call } from "./client";
import { DeckTreeNode, DeckTreeRequest, SetDeckCollapsedRequest, SetDeckCollapsedRequest_Scope } from "./proto/anki/decks_pb";
import { String as StringMessage } from "./proto/anki/generic_pb";

/** A deck in the tree, with the cards left to study today (subdecks included). */
export interface DeckNode {
  id: bigint;
  /** The deck's own name, without its parents ("Child" of "Parent::Child"). */
  name: string;
  /** 1 for a top-level deck, 2 for its subdecks, ... */
  level: number;
  collapsed: boolean;
  newCount: number;
  learnCount: number;
  reviewCount: number;
  children: DeckNode[];
}

/** The id of the Default deck, which every collection has. */
const DEFAULT_DECK_ID = 1n;

/**
 * The top-level decks with their subdecks and today's counts. An empty Default deck
 * is left out, so an empty collection gives [].
 */
export async function deckTree(): Promise<DeckNode[]> {
  // With `now` set the engine fills in the counts (and the deck list's collapse state).
  const request = new DeckTreeRequest({ now: BigInt(Math.floor(Date.now() / 1000)) });
  const root = DeckTreeNode.fromBinary(await call("deckTree", request.toBinary()));
  // The engine hides an empty Default deck, except when it is the only deck: an empty
  // collection. Here that is no deck at all (the Decks screen's empty state).
  const [only, ...others] = root.children;
  if (
    only &&
    others.length === 0 &&
    only.deckId === DEFAULT_DECK_ID &&
    only.children.length === 0 &&
    only.totalIncludingChildren === 0
  ) {
    return [];
  }
  return root.children.map(toDeckNode);
}

function toDeckNode(node: DeckTreeNode): DeckNode {
  return {
    id: node.deckId,
    name: node.name,
    level: node.level,
    collapsed: node.collapsed,
    newCount: node.newCount,
    learnCount: node.learnCount,
    reviewCount: node.reviewCount,
    children: node.children.map(toDeckNode),
  };
}

/**
 * Collapses or expands a parent deck in the deck list; stored in the collection.
 * This is the collapse state of Anki's main deck list (its "deck browser", scope
 * REVIEWER), the one `deckTree` reads when counts are asked for; the scope BROWSER is
 * the card browser's sidebar.
 */
export async function setCollapsed(id: bigint, collapsed: boolean): Promise<void> {
  const request = new SetDeckCollapsedRequest({ deckId: id, collapsed, scope: SetDeckCollapsedRequest_Scope.REVIEWER });
  await call("setDeckCollapsed", request.toBinary());
}

/** "Studied 3 cards in 1.2 minutes today (24s/card)", from the collection's review log. */
export async function studiedToday(): Promise<string> {
  // `studiedToday` reads today's reviews and renders Anki's message (English);
  // `studiedTodayMessage` only renders numbers given to it.
  // The message has a line break, and bidi marks around each number (as review.ts's
  // interval labels): it is shown as one line of English text.
  const message = StringMessage.fromBinary(await call("studiedToday")).val;
  return message
    .replace(/[⁦-⁩‎‏]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
