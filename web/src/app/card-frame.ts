// The page a card is shown in: a sandboxed iframe (`sandbox="allow-scripts"`, an
// opaque origin) with Anki's own reviewer CSS, the note type's CSS and Anki's MathJax,
// vendored in public/anki/ (see LICENSE-NOTE.md there).
// License: GNU AGPL, version 3 or later.
//
// Anki's files: the frame fetches none of them. Its opaque origin keeps it out of the
// service worker's control (in Chromium its requests go straight to the network, and
// the service worker spec leaves opaque-origin clients uncontrolled), so offline every
// request of its own would fail. The app reads them instead (`cardAssets`, a same-origin
// fetch the service worker answers from its cache) and gives them to the page:
// Anki's CSS as <style> in the page, the app's frame script (pocket-card.js) as the
// page's one inline <script>, allowed by its sha256 hash, and MathJax (its configuration,
// the combined component and its fonts) as Blobs by postMessage, which the frame's script
// turns into blob: URLs of its own. The CSP below lets the frame load nothing else: no
// network at all, no other inline script (a card's own <script> does not run), scripts
// only from that hash and the frame's own blob: URLs.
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

/** What of Anki's files goes into the card's page itself. */
export interface CardPageAssets {
  /** Anki's webview.css (its colour variables) and reviewer.css, in this order: their text. */
  styles: readonly string[];
  /** The app's frame script, public/anki/pocket-card.js: its text, inlined. */
  script: string;
  /** The CSP hash source of `script` (`sha256-<base64>`, see `scriptHash`). */
  scriptHash: string;
}

/** MathJax for the frame, which asks for it with `{ pocketCard: "mathjax" }`. */
export interface MathJaxFiles {
  /** Anki's MathJax configuration (public/anki/mathjax.js). */
  config: Blob;
  /** MathJax's combined component (tex-chtml-full.js). */
  script: Blob;
  /** MathJax's fonts by file name ("MathJax_Main-Regular.woff"). */
  fonts: Record<string, Blob>;
}

/** Everything of Anki's the card frame needs, read once by the app (`cardAssets`). */
export interface CardAssets extends CardPageAssets {
  mathJax: MathJaxFiles;
}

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
  /** Anki's CSS and the app's frame script (see `cardAssets`). */
  assets: CardPageAssets;
  /** This page's token (letters, digits, "-"): pocket-card.js sends it with every message. */
  token?: string;
}

/** The absolute URL of public/anki/ on this site. */
export function cardAssetsBase(): string {
  return new URL(`${import.meta.env.BASE_URL}anki/`, location.href).href;
}

/** The CSP hash source (`sha256-<base64>`) of an inline script's text. */
export async function scriptHash(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text.replace(/\r\n?/g, '\n'))));
  let binary = "";
  for (const byte of digest) {
    binary += String.fromCharCode(byte);
  }
  return `sha256-${btoa(binary)}`;
}

const MATHJAX = "js/vendor/mathjax/";
const MATHJAX_FONTS = `${MATHJAX}output/chtml/fonts/woff-v2/`;

/**
 * Reads Anki's files for the card frame from `base` (public/anki/ on this site). The
 * app's fetch is same-origin, so the service worker answers it from its cache (offline
 * too). MathJax's fonts are the ones its combined component names (`%%URL%%/<file>`).
 * Fails if any file cannot be read.
 */
export async function fetchCardAssets(base: string, fetcher: typeof fetch = fetch): Promise<CardAssets> {
  const read = async (path: string): Promise<Response> => {
    const response = await fetcher(new URL(path, base).href);
    if (!response.ok) {
      throw new Error(`could not read ${path} for the card (HTTP ${response.status})`);
    }
    return response;
  };
  const javascript = (text: string) => new Blob([text], { type: "text/javascript" });
  const [webview, reviewer, script, config, mathJax] = await Promise.all(
    ["webview.css", "reviewer.css", "pocket-card.js", "mathjax.js", `${MATHJAX}tex-chtml-full.js`].map(async (path) =>
      (await read(path)).text(),
    ),
  );
  const fontFiles = [...new Set([...mathJax.matchAll(/%%URL%%\/([\w-]+\.woff)/g)].map((match) => match[1]))];
  const fonts = Object.fromEntries(
    await Promise.all(fontFiles.map(async (file) => [file, await (await read(`${MATHJAX_FONTS}${file}`)).blob()] as const)),
  );
  return {
    styles: [webview, reviewer],
    script,
    scriptHash: await scriptHash(script),
    mathJax: { config: javascript(config), script: javascript(mathJax), fonts },
  };
}

let loading: Promise<CardAssets> | undefined;

/** Anki's files for the card frame (`fetchCardAssets`), read once; read again after a failure. */
export function cardAssets(): Promise<CardAssets> {
  loading ??= fetchCardAssets(cardAssetsBase()).catch((e: unknown) => {
    loading = undefined;
    throw e;
  });
  return loading;
}

/**
 * The Content-Security-Policy of the card frame: nothing from the network; scripts only
 * the app's frame script (by its hash) and the frame's own blob: URLs (MathJax).
 */
export function cardPolicy(scriptHash: string): string {
  return [
    "default-src 'none'",
    "img-src blob: data:",
    "media-src blob: data:",
    "style-src 'unsafe-inline'",
    "font-src blob: data:",
    `script-src '${scriptHash}' blob:`,
    "base-uri 'none'",
  ].join("; ");
}

/** CSS for a <style>: it cannot end its element. */
const inStyle = (css: string) => css.replace(/<\/style/gi, "<\\/style");

/** A whole page for the card's iframe (its `srcdoc`). */
export function cardDocument({ html, css, ord, night, fontScale, assets, token = "" }: CardDocumentOptions): string {
  if (!/^sha256-[A-Za-z0-9+/]+={0,2}$/.test(assets.scriptHash)) {
    throw new Error(`the frame script's hash must be a sha256 source: ${assets.scriptHash}`);
  }
  if (/<\/script/i.test(assets.script)) {
    throw new Error("the frame script cannot be inlined: it holds </script");
  }
  if (!/^[A-Za-z0-9-]*$/.test(token)) {
    throw new Error(`card page token must be letters, digits and "-": ${token}`);
  }
  const bodyClass = `card card${ord + 1}${night ? " nightMode night_mode" : ""}`;
  return (
    `<!doctype html><html${night ? ' class="night-mode"' : ""}><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${cardPolicy(assets.scriptHash)}">` +
    `<meta name="pocket-token" content="${token}">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    assets.styles.map((style) => `<style>${inStyle(style)}</style>`).join("") +
    // The app's own, before the note type's CSS so that a card can override it.
    `<style>html{zoom:${fontScale}}img[src="${MISSING_MEDIA_SRC}"]{display:none!important}` +
    `[src^="${FRAME_MEDIA_PREFIX}"]{visibility:hidden}` +
    // Anki's replay button is a link; here a <button> (review.ts), without a button's looks.
    `.replay-button{-webkit-appearance:none;appearance:none;background:none;border:0;padding:0;margin:3px;` +
    `font:inherit;color:inherit;cursor:pointer}</style>` +
    `<style>${inStyle(css)}</style>` +
    // Runs before the card is parsed: its link guard must be in place first. It loads
    // MathJax itself, from the app's Blobs.
    `<script>${assets.script}</script>` +
    `</head><body class="${bodyClass}"><div id="qa" dir="auto">${withoutHeadTags(html.replace(/<script>\s*try\s*\{\s*anki\.imageOcclusion\.setup\(\);[\s\S]*?<\/script>/g, ''))}</div></body></html>`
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
