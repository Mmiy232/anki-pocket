// Anki 26.11's MathJax configuration (_aqt/data/web/js/mathjax.js), vendored.
// Two changes for Anki Pocket: `loader.paths.mathjax` is "pocket-mathjax:", not Anki's
// /_anki/js/vendor/mathjax: the card frame runs this file and MathJax from blob: URLs
// it makes from the app's Blobs (src/app/card-frame.ts), so there is no folder to point
// at, and MathJax needs none (the combined component holds everything Anki asks for;
// pocket-card.js gives it its fonts). Anything it tried to load from there would be a
// "pocket-mathjax:" URL, which the frame's CSP refuses: never the network. And
// `loader.versionWarnings` is off (the combined component holds the TeX packages Anki
// asks for, so MathJax warned "No version information" for each on every card).
"use strict";const packages=["noerrors","mathtools"];function packagesForLoading(s){return s.map(a=>`[tex]/${a}`)}window.MathJax={tex:{displayMath:[["\\[","\\]"]],processEscapes:!1,processEnvironments:!1,processRefs:!1,packages:{"[+]":packages,"[-]":["textmacros"]}},loader:{load:packagesForLoading(packages),versionWarnings:!1,paths:{mathjax:"pocket-mathjax:"}},startup:{typeset:!1}};
