// Entry point of the app (index.html).
// License: GNU AGPL, version 3 or later.
import "./theme.css";
import { mount } from "svelte";
import { restartEngine } from "../engine/session";
import App from "./App.svelte";
import { nav, type Nav } from "./nav.svelte";

/** Handles for tests on the dev server (Playwright); not in the built app. */
export interface PocketDevHooks {
  nav: Nav;
  restartEngine: typeof restartEngine;
}

declare global {
  interface Window {
    __pocket?: PocketDevHooks;
  }
}

if (import.meta.env.DEV) {
  window.__pocket = { nav, restartEngine };
}

mount(App, { target: document.getElementById("app")! });
