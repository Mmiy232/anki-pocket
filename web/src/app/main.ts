// Entry point of the app (index.html).
// License: GNU AGPL, version 3 or later.
import "./theme.css";
import { mount } from "svelte";
import { failNextCall } from "../engine/client";
import { answer, deckCounts, nextCard } from "../engine/review";
import { restartEngine } from "../engine/session";
import App from "./App.svelte";
import { nav, type Nav } from "./nav.svelte";

/** Handles for tests on the dev server (Playwright); not in the built app. */
export interface PocketDevHooks {
  nav: Nav;
  restartEngine: typeof restartEngine;
  /** The engine's counts of a deck (the Decks screen must show the same). */
  deckCounts: typeof deckCounts;
  /** Studies a deck without the Study screen: `answer((await nextCard(id))!.card, 3)` (then `release()` it). */
  nextCard: typeof nextCard;
  answer: typeof answer;
  /** Makes the next engine call of a method fail (a failing answerCard, say). */
  failNextCall: typeof failNextCall;
}

declare global {
  interface Window {
    __pocket?: PocketDevHooks;
  }
}

if (import.meta.env.DEV) {
  window.__pocket = { nav, restartEngine, deckCounts, nextCard, answer, failNextCall };
}

mount(App, { target: document.getElementById("app")! });
