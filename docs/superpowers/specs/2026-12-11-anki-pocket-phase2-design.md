# Anki Pocket — Phase 2 design (the app)

Builds on the Phase 1 engine (`docs/superpowers/specs/2026-12-11-anki-mobile-web-design.md`, binding for everything not restated here) and on `docs/superpowers/plans/2026-12-11-anki-pocket-engine.md` ("Carried into Phase 2").

## Intent
The user studies on an iPhone (iOS 17+, Safari, app added to the Home Screen) and wants a real daily app in the spirit of AnkiMobile: deck list, full study screen, making and editing flashcards on the phone, browsing, deck options, statistics, settings, backups. They also want Claude (in this desktop session) to be able to (a) push app updates and (b) make or update flashcards for them. The user asked for all steps to be done one after another without further questions (2026-12-11).

## Goals
1. Daily study works fully offline after the first load, opens in under ~3 s, and never loses an answer.
2. Screens with AnkiMobile's feel (English UI, iOS look: large titles, bottom bar, sheets, safe areas, light/dark), not a copy of its artwork or name.
3. Cards look as they do in Anki: Anki's own reviewer CSS and card templates, MathJax, Arabic text right-to-left inside cards (`dir="auto"`).
4. Claude-made decks: a script turns a simple card list into an `.apkg` with stable note ids, so re-importing an updated file updates the same notes instead of duplicating them.

## Non-goals
Sync, Arabic UI, add-ons, image-occlusion editor, audio recording, LaTeX generation, iOS < 17, App Store.

## Anti-goals
- Losing study history or media, including through an update, an engine crash, or a second tab.
- An update replacing the app in the middle of a study session.
- Uploading the user's decks anywhere. Claude-made decks travel to the phone only through files sent to the user (never committed, never on Pages).

## Approaches considered (UI)
- **Svelte 5 single-page app (chosen).** The spec named Svelte (Anki's own UI tech); small runtime, good for many screens. 
- Plain TypeScript DOM: no dependency, but six screens of state by hand costs more and reviews worse.
- React: larger runtime, nothing gained over Svelte here.

For deck options and statistics: **reuse Anki 26.11's own compiled SvelteKit pages** (shipped in Anki's `_aqt/data/web/sveltekit`, AGPL), shown in an iframe with a `fetch` shim that routes their `POST /_anki/<method>` calls to our engine. Rebuilding those screens by hand was the alternative; it costs weeks and drifts from Anki's behaviour.

## Decisions
- **Shell:** `index.html` becomes the app (the spike stays at `spike.html` for debugging). Bottom tab bar: Decks, Browse, Add (+), Stats, Settings. Push navigation with slide transitions inside a tab; sheets for pickers and menus.
- **Engine ownership:** one engine per origin, held with a Web Lock; collection open retries with backoff; an engine abort or timeout goes through one restart path that rejects pending calls and reopens.
- **Decks screen:** tree with collapse, New/Learn/Due counts in blue/red/green, tap to study, long-press/menu for rename, delete (confirm), options, add subdeck; "Import" from Files; congrats screen when done; studied-today line.
- **Study screen:** card in a sandboxed iframe with Anki's `reviewer.css`, the note type CSS, `card`/`nightMode` classes, MathJax; tap the card or "Show Answer" to reveal; four buttons with intervals above them; tap zones (configurable); Undo; menu: Edit note, Flag (colours), Mark, Bury card/note, Suspend card/note, Card info; `[sound:]` and AV tags play with `<audio>` and a replay button; the card stays on screen until `answer()` succeeds. Media served from the engine Worker as blob URLs whose lifetime is tied to the card.
- **Add/Edit:** note type and deck pickers, one field per editor (contenteditable, bold/italic/underline/cloze buttons, insert image from Photos into the media folder), tags with suggestions, sticky last-used note type/deck, duplicate check on the first field.
- **Browse:** search box with Anki search syntax, quick filters (deck, today, due, flags, suspended), card list (sort field, deck, due), tap to edit; delete note with confirmation; suspend/flag from a row menu.
- **Deck options & Stats:** Anki's SvelteKit `deck-options` and `graphs` pages in an iframe; fetch shim; Anki's own translations (English) via `i18nResources`.
- **Settings:** theme (auto/light/dark), card font scale, tap zones on/off, show intervals on buttons, storage used and "keep storage" (persist) status, Backup (export `.colpkg`), Export deck (`.apkg`), Import `.colpkg` (replace collection, with confirmation and an automatic backup first), About (versions, source link AGPL).
- **Export/backup:** engine exports to `/anki/export/`; the page gets a disk-backed `File` from OPFS (no full copy in memory) and offers the iOS share sheet (`navigator.share({files})`) or a download link. The collection is reopened after a full export.
- **Offline & updates:** one service worker (COI headers merged in) precaches every built file including the wasm; new versions install in the background; a banner "Update available — tap to reload" appears only outside the study screen.
- **Size:** engine built with English translations only.
- **Wrong file:** a picked file that is not a zip/Anki package gets a plain message.
- **Claude decks:** `scripts/make-deck.py` (WSL venv with `anki==26.11`) reads a JSON/Markdown card list (deck, note type Basic/Basic+reverse/Cloze, fields, tags, optional images) and writes an `.apkg` into git-ignored `decks-out/`. Note GUIDs are derived from a stable per-card id so updated files update notes on import. Claude sends the file to the user; the user imports it in the app.

## Order (each batch ends with tests, review, publish, and an iPhone check by the user)
- **2a** — app shell, engine ownership/restart, decks screen, full study screen, import in-app, offline + update banner, English-only engine, wrong-file message.
- **2b** — add/edit note, browse, deck management, `make-deck.py`.
- **2c** — deck options, stats, settings, export/backup, `.colpkg` import.

## Left to the builder
Visual details within the iOS/AnkiMobile spirit, component structure, test split (Playwright Chromium for behaviour; WebKit cases stay `fixme` on Windows), exact precache tooling.
