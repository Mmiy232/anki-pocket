# Vendored Anki files

The files in this folder, except `pocket-card.js`, `js/vendor/mathjax/LICENSE` and this note, come from
**Anki 26.11** (https://github.com/ankitects/anki, commit
`3bd448040c3dd432134fa2e0284dd9a703b0b726`), the same version as the engine. They
were taken from the Anki 26.11 Windows build (`_aqt/data/web/`) and keep Anki's
licence, **GNU AGPL-3.0-or-later**. MathJax itself (and the mhchem extension in its
combined component) is under the **Apache License 2.0**, as shipped by Anki: its licence
text is in `js/vendor/mathjax/LICENSE` (the Apache-2.0 terms, copied from the licence
file of the same Anki 26.11 build, as Anki's build has no separate MathJax licence file).

| File here | From Anki's `_aqt/data/web/` | Changes |
| --- | --- | --- |
| `reviewer.css` | `css/reviewer.css` | `sourceMappingURL` comment removed (the map is not shipped) |
| `webview.css` | `css/webview.css` | same; provides the colour variables (`--canvas`, `--fg`, ...) that `reviewer.css` uses |
| `mathjax.js` | `js/mathjax.js` (Anki's MathJax configuration) | `loader.paths.mathjax` is `pocket-mathjax:` instead of `/_anki/js/vendor/mathjax` (the card frame runs MathJax from blob: URLs and gives it its fonts; nothing is loaded from that path); `loader.versionWarnings` off (no "No version information" console warning per card) |
| `js/vendor/mathjax/tex-chtml-full.js` | `js/vendor/mathjax/tex-chtml-full.js` (MathJax 3.2.2) | none |
| `js/vendor/mathjax/output/chtml/fonts/woff-v2/*.woff` | same path | none |
| `js/vendor/mathjax/LICENSE` | — (MathJax's licence, Apache-2.0; its terms copied from the licence file of the Anki 26.11 build) | added here |

Only what MathJax needs to typeset TeX in CommonHTML is here: the combined component
and its fonts (the app reads them all and hands them to the card frame, see
`src/app/card-frame.ts`). Left out on purpose:
`js/vendor/mathjax/a11y/` and `js/vendor/mathjax/sre/` (accessibility extensions and
speech rules, loaded only if a reader turns them on in MathJax's context menu, which
cannot keep its settings in the card frame anyway: no storage in an opaque origin),
Anki's `reviewer.js` (the app shows and answers cards itself) and jQuery.

`pocket-card.js` is Anki Pocket's own (AGPL-3.0-or-later): the small script that runs
first in the card frame (keeps clicks from navigating it, gives MathJax's menu a storage
that keeps nothing, puts the card's media in place, runs MathJax from the app's Blobs
and typesets, scrolls to the answer,
reports taps, links and play buttons to the app).
