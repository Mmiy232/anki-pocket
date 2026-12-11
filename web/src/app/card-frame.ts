// The page a card is shown in: a sandboxed iframe (`sandbox="allow-scripts"`, an
// opaque origin) with Anki's own reviewer CSS, the note type's CSS and Anki's MathJax,
// vendored in public/anki/ (see LICENSE-NOTE.md there).
// License: GNU AGPL, version 3 or later.
//
// Loading the vendored files: the frame has an opaque origin, so for it the app's own
// files are cross-origin, and the app's COEP (require-corp, inherited by the srcdoc
// page) blocks cross-origin no-cors loads without a CORP header. The service worker
// that adds headers on Pages (coi-sw.js) does not control an opaque-origin frame, and
// Pages cannot send CORP. So every file is fetched by CORS (`crossorigin`; MathJax's
// fonts are CORS anyway), which passes COEP with `Access-Control-Allow-Origin: *`:
// GitHub Pages sends it on every file, vite.config.ts on /anki/*. The CSP below lets
// the frame load nothing else: no network, no inline script (a card's own <script>
// does not run).
//
// The card's pictures: the app's blob URLs (review.ts) do not load in an opaque-origin
// frame (Chromium: "Not allowed to load local resource"). So `frameMedia` swaps them
// for tokens and the frame's script (pocket-card.js) asks the app for the Blobs by
// postMessage and makes its own blob URLs, which die with the frame's page.
//
// Staying on the card: the CSP limits what the page loads, not where the frame goes.
// The sandbox stops forms, popups and top navigation; pocket-card.js stops links (the
// app opens them outside; in-card "#" links it scrolls to itself); cardDocument takes
// every <meta> out of the card (a refresh would navigate), every <base> (it would
// turn an in-card link into one to another site; the CSP forbids <base> too) and every
// <link> (preconnect, prefetch: requests the CSP may not cover). Each page gets a random
// `token` that its script sends with every message: the app answers only the page it
// rendered last (Study.svelte), and puts the card back if the frame loads anything else.
//
// Sounds: the card's play buttons (review.ts) only tell the app which sound to play;
// the app plays it (Study.svelte, sound.ts), so the frame needs no audio of its own.

import { MISSING_MEDIA_SRC } from "../engine/review";

/** How a card's media waiting for its Blob starts its `src` in the frame (hidden till then). */
export const FRAME_MEDIA_PREFIX = "data:,pocket-media-";

export interface CardDocumentOptions {
  /** The card side's HTML; its media as blob URLs the frame can load, or as frameMedia tokens. */
  html: string;
  /** The note type's CSS. */
  css: string;
  /** The card's template number (0 for Card 1): the body gets `card card{ord+1}`. */
  ord: number;
  /** Anki's night mode: `nightMode night_mode` on the body, `night-mode` on the root. */
  night: boolean;
  /** Text size, 1 = Anki's 100%. */
  fontScale: number;
  /** Absolute URL of the vendored Anki files, ending in "/" (see `cardAssetsBase`). */
  base: string;
  /** This page's token (letters, digits, "-"): pocket-card.js sends it with every message. */
  token?: string;
}

/** The absolute URL of public/anki/ on this site. */
export function cardAssetsBase(): string {
  return new URL(`${import.meta.env.BASE_URL}anki/`, location.href).href;
}

/** The Content-Security-Policy of the card frame, allowing only `base` for styles, fonts and scripts. */
export function cardPolicy(base: string): string {
  return [
    "default-src 'none'",
    "img-src blob: data:",
    "media-src blob: data:",
    `style-src 'unsafe-inline' ${base}`,
    `font-src blob: data: ${base}`,
    `script-src ${base}`,
    "base-uri 'none'",
  ].join("; ");
}

/** A whole page for the card's iframe (its `srcdoc`). */
export function cardDocument({ html, css, ord, night, fontScale, base, token = "" }: CardDocumentOptions): string {
  if (!/^https?:\/\/[^\s"'<>;]+\/$/.test(base)) {
    throw new Error(`card assets base must be an absolute http(s) URL ending in "/": ${base}`);
  }
  if (!/^[A-Za-z0-9-]*$/.test(token)) {
    throw new Error(`card page token must be letters, digits and "-": ${token}`);
  }
  const bodyClass = `card card${ord + 1}${night ? " nightMode night_mode" : ""}`;
  return (
    `<!doctype html><html${night ? ' class="night-mode"' : ""}><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${cardPolicy(base)}">` +
    `<meta name="pocket-token" content="${token}">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<link rel="stylesheet" crossorigin href="${base}webview.css">` +
    `<link rel="stylesheet" crossorigin href="${base}reviewer.css">` +
    // The app's own, before the note type's CSS so that a card can override it.
    `<style>html{zoom:${fontScale}}img[src="${MISSING_MEDIA_SRC}"]{display:none!important}` +
    `[src^="${FRAME_MEDIA_PREFIX}"]{visibility:hidden}` +
    // Anki's replay button is a link; here a <button> (review.ts), without a button's looks.
    `.replay-button{-webkit-appearance:none;appearance:none;background:none;border:0;padding:0;margin:3px;` +
    `font:inherit;color:inherit;cursor:pointer}</style>` +
    `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>` +
    // Not deferred: its link guard must be in place before the card is parsed.
    `<script crossorigin src="${base}pocket-card.js"></script>` +
    `<script defer crossorigin src="${base}mathjax.js"></script>` +
    `<script defer crossorigin src="${base}js/vendor/mathjax/tex-chtml-full.js"></script>` +
    `</head><body class="${bodyClass}"><div id="qa" dir="auto">${withoutHeadTags(html)}</div></body></html>`
  );
}

/**
 * The card's HTML without any <meta>, <base> or <link> tag: in a page's body they do
 * nothing a card needs. `<meta http-equiv="refresh">` (its value may even be written
 * with entities) would navigate the frame away, `<base href>` would make an in-card
 * link ("#x") point to another site, and a `<link rel="preconnect">` (or prefetch...)
 * could reach the network. Removed again until none is left, so that taking one out
 * cannot join the pieces around it into a new one.
 */
function withoutHeadTags(html: string): string {
  const tags = /<(?:meta|base|link)(?![a-z0-9-])[^>]*>?/gi;
  let out = html;
  for (let before = ""; before !== out; ) {
    before = out;
    out = out.replace(tags, "");
  }
  return out;
}

/**
 * A card side's HTML for the frame: each of the app's blob URLs in it (`media`, the
 * ReviewCard's) becomes a token `${FRAME_MEDIA_PREFIX}<n>`; `blobs` gives the Blob of
 * each token, for the frame (it asks with the message `{ pocketCard: "media" }`).
 * Blob URLs are unique, so they are replaced as plain strings.
 */
export function frameMedia(html: string, media: ReadonlyMap<string, Blob>): { html: string; blobs: Record<string, Blob> } {
  const blobs: Record<string, Blob> = {};
  let out = html;
  for (const [url, blob] of media) {
    if (out.includes(url)) {
      const token = `${FRAME_MEDIA_PREFIX}${Object.keys(blobs).length}`;
      out = out.split(url).join(token);
      blobs[token] = blob;
    }
  }
  return { html: out, blobs };
}
