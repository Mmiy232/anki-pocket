// Unit tests for the card frame's page (src/app/card-frame.ts) and how review.ts finds
// a picture's media file in a card's HTML.
import { describe, expect, it } from "vitest";
import { cardDocument, cardPolicy, FRAME_MEDIA_PREFIX, frameMedia } from "../src/app/card-frame";
import { MISSING_MEDIA_SRC, mediaFileName } from "../src/engine/review";

const BASE = "http://localhost:5179/anki/";

function doc(overrides: Partial<Parameters<typeof cardDocument>[0]> = {}): string {
  return cardDocument({ html: "<b>Front</b>", css: ".card { color: red; }", ord: 0, night: false, fontScale: 1, base: BASE, ...overrides });
}

describe("cardDocument", () => {
  it("is a whole page with Anki's CSS, the note type's CSS and the card", () => {
    const page = doc();
    expect(page.startsWith("<!doctype html>")).toBe(true);
    expect(page).toContain(`<link rel="stylesheet" crossorigin href="${BASE}reviewer.css">`);
    expect(page).toContain("<style>.card { color: red; }</style>");
    expect(page).toContain('<body class="card card1"><div id="qa" dir="auto"><b>Front</b></div></body>');
    // Anki's MathJax configuration, then MathJax, in this order.
    const config = page.indexOf(`src="${BASE}mathjax.js"`);
    const mathJax = page.indexOf(`src="${BASE}js/vendor/mathjax/tex-chtml-full.js"`);
    expect(config).toBeGreaterThan(0);
    expect(mathJax).toBeGreaterThan(config);
    // No inline script at all.
    expect(page).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
  });

  it("runs the app's frame script first, before the card is parsed (its link guard)", () => {
    const page = doc();
    const own = page.indexOf(`<script crossorigin src="${BASE}pocket-card.js"></script>`);
    expect(own).toBeGreaterThan(0);
    expect(own).toBeLessThan(page.indexOf(`src="${BASE}mathjax.js"`));
    expect(own).toBeLessThan(page.indexOf("<body"));
  });

  it("fetches every file by CORS (the frame's opaque origin, under the app's COEP)", () => {
    const tags = doc().match(/<(link|script)\b[^>]*>/g)!;
    expect(tags.length).toBe(5);
    for (const tag of tags) {
      expect(tag).toMatch(/ crossorigin /);
    }
  });

  it("sets the CSP first, before anything loads", () => {
    const page = doc();
    const csp = page.indexOf('http-equiv="Content-Security-Policy"');
    expect(csp).toBeGreaterThan(0);
    expect(csp).toBeLessThan(page.indexOf("<link"));
    expect(page).toContain(`content="${cardPolicy(BASE)}"`);
    expect(cardPolicy(BASE)).toBe(
      `default-src 'none'; img-src blob: data:; media-src blob: data:; style-src 'unsafe-inline' ${BASE}; ` +
        `font-src blob: data: ${BASE}; script-src ${BASE}; base-uri 'none'`,
    );
  });

  it("names the template and night mode on the body, as Anki does", () => {
    expect(doc({ ord: 2 })).toContain('<body class="card card3">');
    const night = doc({ night: true });
    expect(night).toContain('<body class="card card1 nightMode night_mode">');
    expect(night).toContain('<html class="night-mode">');
  });

  it("scales the text and hides missing pictures", () => {
    expect(doc({ fontScale: 1.25 })).toContain("html{zoom:1.25}");
    expect(doc()).toContain(`img[src="${MISSING_MEDIA_SRC}"]{display:none!important}`);
  });

  it("keeps pictures waiting for their Blob hidden", () => {
    expect(doc()).toContain(`[src^="${FRAME_MEDIA_PREFIX}"]{visibility:hidden}`);
  });

  it("gives the page its token, in the head before anything the card brings", () => {
    const page = doc({ token: "t0k3n" });
    expect(page).toContain('<meta name="pocket-token" content="t0k3n">');
    expect(page.indexOf('name="pocket-token"')).toBeLessThan(page.indexOf("<link"));
    expect(() => doc({ token: 'x"><script>' })).toThrow();
  });

  it("takes every <meta> out of the card (a refresh would navigate the frame away)", () => {
    const cases = [
      '<meta http-equiv="refresh" content="0;url=https://example.com/">',
      '<META HTTP-EQUIV=refresh CONTENT="0;url=https://example.com/">',
      '<meta http-equiv="&#114;efresh" content="0;url=https://example.com/">',
      '<meta/http-equiv="refresh"/content="0;url=https://example.com/">',
      '<me<meta>ta http-equiv="refresh" content="0;url=https://example.com/">',
      '<meta content="a>b" http-equiv="refresh">',
    ];
    for (const card of cases) {
      const page = doc({ html: `Front${card}Back` });
      const body = page.slice(page.indexOf("<body"));
      expect(body, card).not.toMatch(/<meta/i);
      expect(body, card).toContain("Front");
    }
    // Text about a <metal> or "<meta" in a word is not a tag and stays.
    expect(doc({ html: "<metal>x</metal>" })).toContain("<metal>x</metal>");
  });

  it("takes every <base> out of the card (it would make an in-card link leave it)", () => {
    const cases = [
      '<base href="https://example.com/">',
      '<BASE HREF=https://example.com/>',
      '<base/href="https://example.com/">',
      '<ba<base>se href="https://example.com/">',
      '<base<meta>  href="https://example.com/">',
    ];
    for (const card of cases) {
      const page = doc({ html: `Front${card}<a href="#x">x</a>` });
      const body = page.slice(page.indexOf("<body"));
      expect(body, card).not.toMatch(/<base(?![a-z])/i);
      expect(body, card).toContain('<a href="#x">x</a>');
    }
    expect(doc({ html: "<basefont>x" })).toContain("<basefont>x");
  });

  it("keeps the note type's CSS inside its <style>", () => {
    expect(doc({ css: "a{}</style><script>alert(1)</script>" })).not.toContain("</style><script>alert(1)");
  });

  it("refuses a base that is not an absolute URL of a folder", () => {
    expect(() => doc({ base: "/anki/" })).toThrow();
    expect(() => doc({ base: "http://x/anki" })).toThrow();
    expect(() => doc({ base: 'http://x/"><script>/' })).toThrow();
  });
});

describe("mediaFileName", () => {
  it("decodes HTML entities and percent escapes", () => {
    expect(mediaFileName("café &amp; crème.png")).toBe("café & crème.png");
    expect(mediaFileName("a&#38;b&#x26;c.jpg")).toBe("a&b&c.jpg");
    expect(mediaFileName("caf%C3%A9.jpg")).toBe("café.jpg");
    expect(mediaFileName("قلب.jpg")).toBe("قلب.jpg");
    expect(mediaFileName("100%.png")).toBe("100%.png");
    expect(mediaFileName("&lt;x&gt; &quot;q&quot; &apos;.png")).toBe(`<x> "q" '.png`);
  });

  it("leaves out what is not a media file name", () => {
    for (const src of ["https://example.com/a.png", "data:image/png;base64,AAAA", "blob:x", "/abs.png", "#frag", ""]) {
      expect(mediaFileName(src)).toBeUndefined();
    }
  });
});

describe("frameMedia", () => {
  it("swaps the app's blob URLs for tokens and gives the Blobs by token", () => {
    const a = new Blob(["a"]);
    const b = new Blob(["b"]);
    const unused = new Blob(["c"]);
    const media = new Map([
      ["blob:http://x/1111", a],
      ["blob:http://x/2222", b],
      ["blob:http://x/3333", unused],
    ]);
    const html = '<img src="blob:http://x/1111"><img src="blob:http://x/2222"><img src="blob:http://x/1111">';
    const out = frameMedia(html, media);
    expect(out.html).toBe(
      `<img src="${FRAME_MEDIA_PREFIX}0"><img src="${FRAME_MEDIA_PREFIX}1"><img src="${FRAME_MEDIA_PREFIX}0">`,
    );
    expect(out.blobs).toEqual({ [`${FRAME_MEDIA_PREFIX}0`]: a, [`${FRAME_MEDIA_PREFIX}1`]: b });
  });

  it("leaves HTML without media as it is", () => {
    expect(frameMedia("<b>x</b>", new Map())).toEqual({ html: "<b>x</b>", blobs: {} });
  });
});
