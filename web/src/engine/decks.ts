// The deck list: the deck tree with today's counts, collapsing parents, and the
// "studied today" line.
// License: GNU AGPL, version 3 or later.

import { call } from "./client";
import { OpChangesWithCount, OpChangesWithId } from "./proto/anki/collection_pb";
import {
  Deck,
  DeckId,
  DeckIds,
  DeckNames,
  DeckTreeNode,
  DeckTreeRequest,
  GetDeckNamesRequest,
  RenameDeckRequest,
  SetDeckCollapsedRequest,
  SetDeckCollapsedRequest_Scope,
} from "./proto/anki/decks_pb";
import { Empty, String as StringMessage } from "./proto/anki/generic_pb";
import { SearchRequest, SearchResponse } from "./proto/anki/search_pb";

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

/**
 * Every normal deck by its full name ("Parent::Child"), for pickers. Filtered decks are
 * left out (a note cannot be added to one), and so is an empty Default deck.
 */
export async function listDeckNames(): Promise<{ id: bigint; name: string }[]> {
  const request = new GetDeckNamesRequest({ skipEmptyDefault: true, includeFiltered: false });
  const names = DeckNames.fromBinary(await call("getDeckNames", request.toBinary()));
  return names.entries.map((entry) => ({ id: entry.id, name: entry.name }));
}

/** Creates a deck with that full name (missing parents are made too); returns its id. */
export async function createDeck(name: string): Promise<bigint> {
  const deck = Deck.fromBinary(await call("newDeck", new Empty().toBinary()));
  deck.name = name;
  return OpChangesWithId.fromBinary(await call("addDeck", deck.toBinary())).id;
}

/** Renames a deck to a new full `::` path; moving a deck under a parent is renaming its path. Its subdecks follow. */
export async function renameDeck(id: bigint, newName: string): Promise<void> {
  await call("renameDeck", new RenameDeckRequest({ deckId: id, newName }).toBinary());
}

/** Deletes the decks (and their subdecks) with all their cards; returns how many cards were removed. */
export async function deleteDecks(ids: bigint[]): Promise<number> {
  return OpChangesWithCount.fromBinary(await call("removeDecks", new DeckIds({ dids: ids }).toBinary())).count;
}

/** How many cards a deck has, its subdecks included unless `includeChildren` is false. */
export async function deckCardCount(id: bigint, includeChildren = true): Promise<number> {
  const deck = (await listDeckNames()).find((d) => d.id === id);
  if (!deck) {
    return 0;
  }
  // In a search `\`, `"`, `*` and `_` need a backslash; `deck:name` takes the subdecks along.
  const quoted = deck.name.replace(/([\\"*_])/g, "\\$1");
  const search = includeChildren ? `deck:"${quoted}"` : `deck:"${quoted}" -deck:"${quoted}::*"`;
  const found = SearchResponse.fromBinary(await call("searchCards", new SearchRequest({ search }).toBinary()));
  return found.ids.length;
}

export async function getNormalDeck(did:bigint){
 const deck=Deck.fromBinary(await call('getDeck',new DeckId({did}).toBinary()))
 if(deck.kind.case!=='normal')throw Error('Choose a regular deck.')
 return {deck,options:deck.kind.value}
}
export async function saveLimits(did:bigint,newLimit?:number,reviewLimit?:number){
 for(const n of [newLimit,reviewLimit])if(n!==undefined&&(!Number.isInteger(n)||n<0||n>9999))throw Error('Enter a whole number from 0 to 9999.')
 const {deck,options}=await getNormalDeck(did)
 options.newLimit=newLimit
 options.reviewLimit=reviewLimit
 await call('updateDeck',deck.toBinary())
}
export async function countCards(search:string){
 return SearchResponse.fromBinary(await call('searchCards',new SearchRequest({search}).toBinary())).ids.length
}
