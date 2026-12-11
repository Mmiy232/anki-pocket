// Anki Pocket's own script in the card frame (not Anki's; AGPL-3.0-or-later).
// Runs first in the card page's head, before the card is parsed, so that no link can
// navigate the frame (see src/app/card-frame.ts). Once the page is parsed and Anki's
// MathJax has run (DOMContentLoaded comes after deferred scripts) it gets the card's
// media from the app, typesets the card's math and scrolls to the answer as Anki's
// reviewer does. It tells the app when the card was tapped. The frame has an opaque
// origin: postMessage is its only way to the app.
//
// Messages to the app, each with this page's token (<meta name="pocket-token">, which
// the app checks): { pocketCard: "media" } (asks for the Blobs of the card's media),
// { pocketCard: "tap" }, { pocketCard: "link", href } (a link the app may open outside),
// { pocketCard: "ready" } (media in place, math typeset).
// From the app: { pocketMedia: { [media token]: Blob } }.
"use strict";
(() => {
  /** card-frame.ts FRAME_MEDIA_PREFIX: media whose Blob the app gives. */
  const MEDIA_PREFIX = "data:,pocket-media-";

  const token = document.head.querySelector('meta[name="pocket-token"]')?.getAttribute("content") ?? "";
  const post = (type, extra) => parent.postMessage({ pocketCard: type, token, ...extra }, "*");
  const XLINK = "http://www.w3.org/1999/xlink";

  const withoutHash = (href) => href.split("#")[0];

  /** Scrolls this frame (only) to the card's element named by `hash` ("#x"), or to the top. */
  function scrollToFragment(hash) {
    let id = hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // keep it as written
    }
    const element = id ? (document.getElementById(id) ?? document.getElementsByName(id)[0]) : undefined;
    window.scrollTo(0, element ? element.getBoundingClientRect().top + window.scrollY : 0);
  }

  document.addEventListener(
    "click",
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      // A link never navigates this frame (it would leave the card, and reach the
      // network): a link within the card is scrolled to here, any other the app opens
      // outside. An <a> without href is no link: a tap on it is a tap on the card.
      const link = target?.closest("a, area");
      const raw = link?.getAttribute("href") ?? link?.getAttributeNS(XLINK, "href") ?? null;
      if (link && raw !== null) {
        event.preventDefault();
        let url;
        try {
          url = new URL(raw, document.baseURI);
        } catch {
          return;
        }
        if (withoutHash(url.href) === withoutHash(document.baseURI)) {
          scrollToFragment(url.hash);
        } else {
          post("link", { href: url.href });
        }
        return;
      }
      // A tap on the card, but not on something of its own (a button, a field...).
      if (!target?.closest("button, input, textarea, select, label, summary, audio, video, [onclick]")) {
        post("tap");
      }
    },
    true,
  );

  /** Puts the card's media in place: blob URLs of this frame, made from the app's Blobs. */
  function loadMedia() {
    const waiting = [...document.querySelectorAll("[src]")].filter((el) =>
      el.getAttribute("src").startsWith(MEDIA_PREFIX),
    );
    if (waiting.length === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const onmessage = (event) => {
        const blobs = event.source === parent ? event.data?.pocketMedia : undefined;
        if (!blobs) {
          return;
        }
        removeEventListener("message", onmessage);
        for (const el of waiting) {
          const blob = blobs[el.getAttribute("src")];
          if (blob instanceof Blob) {
            el.setAttribute("src", URL.createObjectURL(blob));
          }
        }
        resolve();
      };
      addEventListener("message", onmessage);
      post("media");
    });
  }

  /** Typesets the card's math with Anki's MathJax (`typesetPromise` exists once its start-up is done). */
  function typeset() {
    const mathJax = window.MathJax;
    if (!mathJax?.startup?.promise) {
      return Promise.resolve();
    }
    return mathJax.startup.promise
      .then(() => window.MathJax.typesetPromise([document.getElementById("qa")]))
      .catch((e) => console.error("MathJax failed:", e));
  }

  /**
   * The answer side: scrolls the frame to Anki's <hr id=answer>, as Anki's reviewer does.
   * Only this frame scrolls (scrollIntoView would scroll the app around it too).
   */
  function scrollToAnswer() {
    const answer = document.getElementById("answer");
    if (answer) {
      window.scrollTo(0, answer.getBoundingClientRect().top + window.scrollY);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    Promise.all([loadMedia(), typeset()]).finally(() => {
      scrollToAnswer();
      post("ready");
    });
  });
})();
