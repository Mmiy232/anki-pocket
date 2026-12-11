// Anki Pocket's own script in the card frame (not Anki's; AGPL-3.0-or-later).
// Runs after Anki's MathJax (see src/app/card-frame.ts): gets the card's media from
// the app, typesets the card's math, scrolls to the answer as Anki's reviewer does,
// and tells the app when the card was tapped. The frame has an opaque origin:
// postMessage is its only way to the app.
//
// Messages to the app: { pocketCard: "media" } (asks for the Blobs of the card's
// media), { pocketCard: "tap" }, { pocketCard: "ready" } (media in place, math typeset).
// From the app: { pocketMedia: { [token]: Blob } }.
"use strict";
(() => {
  /** card-frame.ts FRAME_MEDIA_PREFIX: media whose Blob the app gives. */
  const MEDIA_PREFIX = "data:,pocket-media-";

  const post = (type) => parent.postMessage({ pocketCard: type }, "*");

  // A tap on the card, but not on something of its own (a link, a button, a field...).
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target?.closest("a, button, input, textarea, select, label, summary, audio, video, [onclick]")) {
      post("tap");
    }
  });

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

  Promise.all([loadMedia(), typeset()]).finally(() => {
    scrollToAnswer();
    post("ready");
  });
})();
