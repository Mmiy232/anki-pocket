// Anki 26.11's MathJax configuration (_aqt/data/web/js/mathjax.js), vendored.
// Two changes for Anki Pocket: `loader.paths.mathjax` points at js/vendor/mathjax next
// to this file (found from this script's own URL), not at Anki's /_anki/js/vendor/mathjax;
// and `loader.versionWarnings` is off (the combined component holds the TeX packages
// Anki asks for, so MathJax warned "No version information" for each on every card).
"use strict";const packages=["noerrors","mathtools"];function packagesForLoading(s){return s.map(a=>`[tex]/${a}`)}window.MathJax={tex:{displayMath:[["\\[","\\]"]],processEscapes:!1,processEnvironments:!1,processRefs:!1,packages:{"[+]":packages,"[-]":["textmacros"]}},loader:{load:packagesForLoading(packages),versionWarnings:!1,paths:{mathjax:new URL("js/vendor/mathjax",document.currentScript.src).href}},startup:{typeset:!1}};
