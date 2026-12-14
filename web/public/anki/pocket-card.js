// Anki Pocket's own script in the card frame (not Anki's; AGPL-3.0-or-later).
// The app puts it in the card page as its one inline script (allowed by its hash, see
// src/app/card-frame.ts), in the head, so it runs before the card is parsed and no
// click can navigate the frame. Once the page is parsed it gets the card's media and
// Anki's MathJax from the app (the frame fetches nothing itself: its opaque origin is
// not controlled by the service worker, so offline its requests would fail), runs
// MathJax from blob: URLs of its own, typesets the card's math and scrolls to the answer
// as Anki's reviewer does. It tells the app when the card was tapped. The frame has an
// opaque origin: postMessage is its only way to the app.
//
// Messages to the app, each with this page's token (<meta name="pocket-token">, which
// the app checks): { pocketCard: "media" } (asks for the Blobs of the card's media),
// { pocketCard: "mathjax" } (asks for MathJax; only a card with math), { pocketCard:
// "tap", x } (x: where across the card, 0 left edge to 1 right edge, for the tap zones),
// { pocketCard: "link", href } (a link the app may open outside), { pocketCard: "play",
// sound: "q:0" } (a sound's play button: the app plays it), { pocketCard: "ready" }
// (media in place, math typeset). A hint field's link shows its hint here (as Anki's own
// inline handler would, which the CSP blocks); it is no tap and no link.
// From the app: { pocketMedia: { [media token]: Blob } } and { pocketMathJax: { config,
// script, fonts: { [file name]: Blob } } } (Anki's MathJax configuration, MathJax's
// combined component and its fonts).
"use strict";
(() => {
  // The frame's opaque origin has no storage: reading localStorage throws, and MathJax's
  // menu (which keeps its settings there) logs an error on every card. It gets a storage
  // that keeps nothing.
  try {
    void window.localStorage;
  } catch {
    const nothing = {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
    };
    try {
      Object.defineProperty(window, "localStorage", { value: nothing, configurable: true });
    } catch {
      // MathJax only logs then
    }
  }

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

  const HTML = "http://www.w3.org/1999/xhtml";
  /**
   * Elements whose own click default the card needs (a checkbox ticks, a <details> opens,
   * a player's controls work). None of them navigates: the frame has no allow-forms, so
   * no form is sent. Their default runs only for a click that went through no link and
   * nothing that may hide one (see `clicked`).
   */
  const OWN_DEFAULT = new Set(["input", "select", "textarea", "button", "label", "summary", "details", "audio", "video"]);

  /** The href of an <a>/<area> (HTML, SVG or xlink), or null when it has none. */
  const hrefOf = (el) => el.getAttribute("href") ?? el.getAttributeNS(XLINK, "href");
  const isAnchor = (el) => el.localName === "a" || el.localName === "area";

  /**
   * The links behind a <use>: a click on its copy lands on the <use> itself. The element it
   * copies, if that is a link, or the links inside it.
   */
  function linksOfUse(use) {
    const raw = use.getAttribute("href") ?? use.getAttributeNS(XLINK, "href") ?? "";
    if (!raw.startsWith("#")) {
      return [];
    }
    let id = raw.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // keep it as written
    }
    const copied = document.getElementById(id);
    if (!copied) {
      return [];
    }
    return [copied, ...copied.querySelectorAll("a, area")].filter((el) => isAnchor(el) && hrefOf(el) !== null);
  }

  /**
   * What a click went through: the link it is on (an <a>/<area> with an href, also one
   * copied directly by a <use>), whether it went through a link at all (a <use> copying
   * several links is one, though which was clicked is unknown), and whether its default
   * may run.
   *
   * The default may run only on an element whose default the card needs, and only when
   * the click went through no <a>, <area> or <use> and no element outside HTML (SVG,
   * MathML): those may carry a link, also one copied from elsewhere (a <use> of a <use>,
   * of a <g> holding one...). Whether they do is not worked out: their default never runs.
   */
  function clicked(event) {
    let link = null;
    let linkLike = false;
    let ownDefault = false;
    let mayHideLink = false;
    for (const node of event.composedPath()) {
      if (!(node instanceof Element)) {
        continue;
      }
      if (node.namespaceURI !== HTML || isAnchor(node) || node.localName === "use") {
        mayHideLink = true;
      }
      if (isAnchor(node)) {
        linkLike = linkLike || hrefOf(node) !== null;
        link = link ?? (hrefOf(node) !== null ? node : null);
      } else if (node.localName === "use") {
        const links = linksOfUse(node);
        linkLike = linkLike || links.length > 0;
        link = link ?? (links.length === 1 ? links[0] : null);
      } else if (node.namespaceURI === HTML && OWN_DEFAULT.has(node.localName)) {
        ownDefault = true;
      }
    }
    return { link, linkLike, keepDefault: ownDefault && !mayHideLink };
  }

  /**
   * Anki's hint field ({{hint:Field}}): rslib renders `<a class=hint href="#" onclick=...>`
   * and right after it the hidden `<div id="hint..." class=hint>`. Its onclick (hide the
   * link, show the div) is inline, which the card's CSP blocks: this does it instead.
   * Returns the div of `link` when it is such a hint link.
   */
  function hintTextOf(link) {
    if (link.localName !== "a" || link.namespaceURI !== HTML || !link.classList.contains("hint")) {
      return null;
    }
    const text = link.nextElementSibling;
    return text?.localName === "div" && text.classList.contains("hint") ? text : null;
  }

  // No click navigates this frame (it would leave the card, and reach the network). Every
  // click's default is cancelled, except on an element whose default the card needs, when
  // the click went through nothing that may hold a link (see `clicked`). A link within the
  // card is scrolled to here, any other the app opens outside. Listeners on window,
  // capture phase, registered before the card's own scripts: they run first.
  addEventListener(
    "click",
    (event) => {
      const { link, linkLike, keepDefault } = clicked(event);
      if (!keepDefault) {
        event.preventDefault();
      }
      if (link) {
        // A hint shows its text, as in Anki (no tap: the answer stays hidden).
        const hintText = hintTextOf(link);
        if (hintText) {
          link.style.display = "none";
          hintText.style.display = "block";
          return;
        }
        let url;
        try {
          url = new URL(hrefOf(link), document.baseURI);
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
      if (linkLike) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      // A sound's play button (review.ts): the app plays the sound.
      const play = target?.closest("button[data-pocket-play]");
      if (play) {
        post("play", { sound: play.getAttribute("data-pocket-play") });
        return;
      }
      // A tap on the card, but not on something of its own (a button, a field...). An <a>
      // without href is no link: a tap on it is a tap on the card.
      if (!target?.closest("button, input, textarea, select, label, summary, audio, video, [onclick]")) {
        post("tap", { x: innerWidth > 0 ? Math.min(Math.max(event.clientX / innerWidth, 0), 1) : 0.5 });
      }
    },
    true,
  );
  // Other buttons (middle, right) open nothing either; they are no tap and open no link.
  addEventListener(
    "auxclick",
    (event) => {
      if (!clicked(event).keepDefault) {
        event.preventDefault();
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
    return ask("media", "pocketMedia").then((blobs) => {
      for (const el of waiting) {
        const blob = blobs[el.getAttribute("src")];
        if (blob instanceof Blob) {
          el.setAttribute("src", URL.createObjectURL(blob));
        }
      }
    });
  }

  /** The app's answer to `post(type)`: the `key` of its next message that has one. */
  function ask(type, key) {
    return new Promise((resolve) => {
      const onmessage = (event) => {
        const value = event.source === parent ? event.data?.[key] : undefined;
        if (!value) {
          return;
        }
        removeEventListener("message", onmessage);
        resolve(value);
      };
      addEventListener("message", onmessage);
      post(type);
    });
  }

  /** Runs a script from a Blob (a blob: URL of this frame); resolves once it ran or failed. */
  function runScript(blob) {
    return new Promise((resolve) => {
      if (!(blob instanceof Blob)) {
        resolve();
        return;
      }
      const script = document.createElement("script");
      script.src = URL.createObjectURL(blob);
      script.onload = script.onerror = () => resolve();
      document.head.append(script);
    });
  }

  /**
   * MathJax's font faces point at its fonts folder ("%%URL%%/<file>"); here each points at
   * `urlOf(file)` instead (when that gives one).
   */
  function pointFonts(urlOf) {
    const faces = window.MathJax?._?.output?.chtml?.fonts?.tex_ts?.TeXFont?.defaultFonts ?? {};
    for (const face of Object.values(faces)) {
      if (typeof face?.src === "string") {
        face.src = face.src.replace(/url\("%%URL%%\/([^"]+)"\)/, (whole, file) => {
          const url = urlOf(file);
          return url ? `url("${url}")` : whole;
        });
      }
    }
  }

  /** MathJax's fonts: blob: URLs of this frame, made from the app's Blobs. */
  function useFonts(fonts) {
    const urls = {};
    for (const [file, blob] of Object.entries(fonts ?? {})) {
      if (blob instanceof Blob) {
        urls[file] = URL.createObjectURL(blob);
      }
    }
    pointFonts((file) => urls[file]);
  }

  /** Anki's MathJax configuration, then MathJax with the app's fonts. */
  function loadMathJax() {
    return ask("mathjax", "pocketMathJax").then((files) =>
      runScript(files.config).then(() => {
        const config = window.MathJax;
        if (!config) {
          return undefined;
        }
        config.startup = {
          ...config.startup,
          ready: () => {
            useFonts(files.fonts);
            window.MathJax.startup.defaultReady();
          },
        };
        return runScript(files.script);
      }),
    );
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

  /**
   * This script as a file (its URL) in a card page of the app before it inlined it (the
   * app before sw.js, still open when this version was published): that page loads
   * Anki's MathJax itself, and its CSP allows fonts from the files' folder. That app
   * does not answer "mathjax": never ask it.
   */
  const ownUrl = document.currentScript?.src ?? "";

  /**
   * The card has math for MathJax: Anki's own test (its reviewer typesets only a card
   * whose HTML holds a \[...\] or \(...\) pair; its MathJax configuration has no
   * other delimiters).
   */
  const MATH = /\\\[(.*?)\\\]|\\\((.*?)\\\)/su;

  /** MathJax for this page: none for a card without math; the app's (from its Blobs), or the one an older page loaded. */
  function startMathJax() {
    if (ownUrl) {
      if (window.MathJax?.startup?.promise) {
        pointFonts((file) => new URL(`js/vendor/mathjax/output/chtml/fonts/woff-v2/${file}`, ownUrl).href);
      }
      return Promise.resolve();
    }
    if (!MATH.test(document.getElementById("qa")?.innerHTML ?? "")) {
      return Promise.resolve();
    }
    return loadMathJax();
  }

  document.addEventListener("DOMContentLoaded", () => {
    Promise.all([loadMedia(), startMathJax().then(typeset)]).finally(() => {
      scrollToAnswer();
      const box = document.getElementById("image-occlusion-container");
      const image = box?.querySelector("img");
      if (image) {
        const draw = () => {
          const canvas = box.querySelector("canvas");
          if (!canvas || !image.naturalWidth) return;
          box.style.cssText = "display:inline-block;position:relative;max-width:100%";
          image.style.cssText = "display:block;max-width:100%;height:auto";
          canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const ctx = canvas.getContext("2d");
          for (const item of document.querySelectorAll('[data-shape="rect"]')) {
            const d = item.dataset;
            const rect = [d.left*canvas.width,d.top*canvas.height,d.width*canvas.width,d.height*canvas.height];
            if(item.classList.contains("cloze-highlight")){
              ctx.strokeStyle="#1fb585";ctx.lineWidth=4;ctx.strokeRect(...rect);
            }else{
              ctx.fillStyle=item.classList.contains("cloze")?"#e25c54":"#ffe69c";
              ctx.fillRect(...rect);
            }
          }
        };
        if(image.complete) draw(); else image.addEventListener("load",draw,{once:true});
      }
      post("ready");
    });
  });
})();
