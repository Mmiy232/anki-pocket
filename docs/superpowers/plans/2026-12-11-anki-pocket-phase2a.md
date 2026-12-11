# Anki Pocket — Phase 2a: Decks, Study, Offline — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Phase 1 spike into the daily-use app: iOS-style shell, deck list, full study screen, in-app import, robust engine ownership, offline use with a safe update banner, and a smaller engine (English only).

**Architecture:** A Svelte 5 single-page app at `web/index.html` on top of the existing engine modules in `web/src/engine/` (client, storage, importer, review). A new `session.ts` owns the engine (Web Lock, open retry, restart after abort). Cards render in a sandboxed iframe with Anki 26.11's own `reviewer.css` and MathJax (vendored from the Anki 26.11 build). One service worker adds COI headers and precaches the build.

**Tech Stack:** Svelte 5 + `@sveltejs/vite-plugin-svelte`, Vite, TypeScript, `@bufbuild/protobuf`, Vitest (node), Playwright (Chromium; WebKit cases `test.fixme` on Windows).

**Spec:** `docs/superpowers/specs/2026-12-11-anki-pocket-phase2-design.md` (Phase 2), which builds on `docs/superpowers/specs/2026-12-11-anki-mobile-web-design.md`.

## Global Constraints

- Anki pinned to 26.11 (commit `3bd448040c3dd432134fa2e0284dd9a703b0b726`) at `/root/src/anki` in WSL; rslib changes only as new patches in `engine/patches/` (one concern each), engine rebuilt with `scripts/build-engine.sh`, refreshed `web/engine-dist/` committed with the change.
- English UI only. Card content keeps `dir="auto"` so Arabic renders right-to-left.
- Never hold the whole collection or media in memory; never lose an answer; a card stays on screen until its `answer()` succeeds.
- No network calls from the engine; the user's decks are never committed (`testdata/`, `decks-out/` git-ignored).
- All URLs go through `import.meta.env.BASE_URL` (Pages serves at `/anki-pocket/`).
- Target iOS 17+ Safari; tests run in Chromium; WebKit browser cases stay `test.fixme` on Windows.
- From Git Bash: `export MSYS_NO_PATHCONV=1` before `wsl -d Ubuntu -- ...` with `/root` paths. LF line endings. Local commits only; never push.
- Licence AGPL-3.0-or-later. Vendored Anki files keep Anki's licence; add `web/public/anki/LICENSE-NOTE.md` naming their source (Anki 26.11, ankitects/anki, AGPL-3.0).
- Vendored Anki web assets come from the Anki 26.11 Windows build already extracted at `C:\Users\asus\AppData\Local\Temp\claude\s\973807393904\scratchpad\anki-extract\PFiles64\Anki\app_packages\_aqt\data\web` (same version as the engine).

## Review Focus

1. **App killed or reloaded on the study screen** → on reopen the engine lock is free, the collection opens (with retry) and every answered card is kept → Task 1 test `reopen after kill keeps answers and opens`.
2. **A second tab opens the app** → it does not open the collection; it shows "Anki Pocket is open in another tab" and stays harmless → Task 1 test `second tab does not open the collection`.
3. **Deck tree with subdecks, some with nothing due** → counts match the engine and studying a finished deck shows the congrats screen → Task 4 and Task 5 tests.
4. **Card with Arabic text, a missing picture, a non-ASCII picture name, or sound only** → renders without error, missing media shows nothing, sound gets a play button → Task 5/6 tests.
5. **An update is published while the user studies** → no reload happens on the study screen; the banner appears after leaving it → Task 7 test `update banner waits for study to end`.

---

### Task 1: Engine session — ownership, open retry, restart, wrong-file check

**Files:**
- Create: `web/src/engine/session.ts`
- Modify: `web/src/engine/importer.ts` (zip check before copying)
- Test: `web/test/session.node.test.ts`, `web/test/session.browser.test.ts`

**Interfaces:**
- Consumes: `openEngine`, `closeEngine`, `call`, `EngineError` (`client.ts`); `openCollection`, `closeCollection` (`storage.ts`).
- Produces:
  - `startSession(options?: { lockName?: string; retries?: number; backoffMs?: number }): Promise<SessionState>` where `type SessionState = { kind: "ready" } | { kind: "other-tab" } | { kind: "failed"; message: string }`. Takes the Web Lock `"anki-pocket-engine"` with `ifAvailable: true` (held for the page's life); opens engine + collection; retries the open `retries` (default 5) times with backoff starting at `backoffMs` (default 300 ms, doubling) on `EngineError` whose message mentions locked/busy/EACCES or a timeout.
  - `restartEngine(reason: string): Promise<void>` — the one restart path: `closeEngine()` (rejects pending calls), then reopen with the same retry. `call` failures whose message contains `"Aborted("` or the open-timeout error trigger it automatically once (exported `onEngineRestart(listener)` lets the UI show "Restarting…").
  - `class NotAnkiPackageError extends Error` thrown by `importPackage` when the first 4 bytes are not `50 4b 03 04`; message: `This file is not an Anki deck (.apkg or .colpkg).`

- [ ] **Step 1: Failing node tests** (fake transport/locks): `startSession resolves ready`; `retries a busy open then succeeds` (2 failures then ok → 3 attempts); `gives up after retries with failed`; `second holder gets other-tab` (lock not available); `abort error triggers one restart and pending calls reject`.
- [ ] **Step 2: Failing Chromium tests**: `reopen after kill keeps answers and opens` (import small.apkg, answer 2 cards, close page without closing collection, open a new page → `startSession` ready within retries, studied count 2); `second tab does not open the collection` (two pages same context → second `other-tab`); `non-zip file is rejected with NotAnkiPackageError` (a `.txt` File; collection unchanged).
- [ ] **Step 3: Implement** `session.ts` and the importer check.
- [ ] **Step 4: Run** `npx vitest run test/session.node.test.ts` and `npx playwright test session --project=chromium` → all pass; full `npx vitest run` still passes.
- [ ] **Step 5: Commit** `feat(app): engine session with lock, retry and restart`.

### Task 2: English-only engine

**Files:**
- Create: `engine/patches/0004-english-only-translations.patch` (or a build-script step that limits rslib's translation sources to English — pick the smaller, reproducible change and say why in the report)
- Modify: `scripts/build-engine.sh` if needed; refreshed `web/engine-dist/`
- Test: `web/test/engine.node.test.ts` (extend)

- [ ] **Step 1: Record before**: size of `anki-wasm.wasm` (raw and gzip -9) in the report.
- [ ] **Step 2: Failing test** `engine exposes English translations only`: `i18nResources` for `["en"]` returns English strings (e.g. the `Again` button text) and asking for `["de"]` still returns English text (no German bundled).
- [ ] **Step 3: Implement + rebuild** in WSL (`source scripts/env.sh; scripts/build-engine.sh`, run in the background, read its log).
- [ ] **Step 4: Run** `npx vitest run` and `npx playwright test --project=chromium` (includes the big import) → all pass; record the new wasm size (expect several MB smaller).
- [ ] **Step 5: Commit** `perf(engine): English-only translations` (includes `web/engine-dist/`).

### Task 3: App shell (Svelte 5)

**Files:**
- Modify: `web/package.json` (add `svelte`, `@sveltejs/vite-plugin-svelte`, `svelte-check`), `web/vite.config.ts` (svelte plugin), `web/index.html` (the app entry; remove the redirect to the spike), `web/tsconfig.json`
- Create: `web/src/app/main.ts`, `web/src/app/App.svelte`, `web/src/app/nav.svelte.ts` (tab + push stack state), `web/src/app/ui/` (TabBar, NavBar with large title, Sheet, Button, List/Row), `web/src/app/theme.css` (iOS system colours, light/dark via `prefers-color-scheme` and a `data-theme` override, safe-area insets, `-webkit-tap-highlight-color: transparent`, no text selection on chrome), `web/src/app/screens/Placeholder.svelte`
- Test: `web/test/app-shell.browser.test.ts`

**Interfaces:**
- Produces: `nav` store with `tab: "decks" | "browse" | "add" | "stats" | "settings"`, `push(screen: Screen)`, `pop()`, `current`; `type Screen = { name: string; props?: Record<string, unknown> }`. Screens register by name in `App.svelte`. The shell calls `ensureIsolation()` (coi) then `startSession()`; shows a full-screen state for `other-tab` / `failed` (with "Try again"), and a "Restarting…" toast on `onEngineRestart`.
- Tabs Browse, Add, Stats show `Placeholder` ("Coming in the next update"); Settings shows version, storage used/quota, "Source code (AGPL-3.0)" link.
- Add `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`, `apple-mobile-web-app-capable`, status-bar style, `manifest.webmanifest` (name "Anki Pocket", display standalone, theme colours) and app icons (simple generated PNGs 180/192/512, original artwork — not Anki's or AnkiMobile's logo).

- [ ] **Step 1: Failing Chromium tests**: `app loads with tab bar and Decks title`; `tabs switch screens`; `push and pop slide a screen`; `dark mode follows the system` (emulate `colorScheme: "dark"` → body background dark); `manifest is linked and valid JSON`.
- [ ] **Step 2: Implement.** Keep the spike reachable at `spike.html`.
- [ ] **Step 3: Run** `npx svelte-check`, `npx tsc --noEmit`, `npx vitest run`, `npx playwright test --project=chromium` → pass (update `pages.browser.test.ts` for the new index).
- [ ] **Step 4: Commit** `feat(app): iOS-style shell`.

### Task 4: Decks screen and in-app import

**Files:**
- Create: `web/src/app/screens/Decks.svelte`, `web/src/app/screens/ImportSheet.svelte`, `web/src/engine/decks.ts`
- Test: `web/test/decks.browser.test.ts`

**Interfaces:**
- Produces (`decks.ts`): `deckTree(): Promise<DeckNode[]>` with `interface DeckNode { id: bigint; name: string; level: number; collapsed: boolean; newCount: number; learnCount: number; reviewCount: number; children: DeckNode[] }` (from `deckTree` with `now` set so counts are filled); `setCollapsed(id: bigint, collapsed: boolean): Promise<void>` (browser collapse state, engine method `setDeckCollapsed`); `studiedToday(): Promise<string>` (engine `studiedTodayMessage`, English).
- Decks screen: large title "Decks"; rows indented by level with a disclosure triangle for parents; counts right-aligned in blue (new) / red (learn) / green (due), zero shown dim; tap row → push `Study` with the deck id (Task 5); footer line with studied today; top-right "Import" button → file picker (`accept=".apkg,.colpkg,application/zip,application/octet-stream"`) → `ImportSheet` with copy progress (bytes), "Importing…" spinner, result "N notes added, M updated", or the error (NotAnkiPackageError message as is). On first successful import call `navigator.storage.persist()`. Empty collection: friendly empty state with the Import button. Refresh counts when the screen becomes visible again.

- [ ] **Step 1: Failing tests**: `deck tree lists imported decks with counts` (small.apkg: names and counts equal `deckCounts` from `review.ts`); `subdecks indent and collapse` (use a generated deck with `Parent::Child` — extend `scripts/make-test-decks.py` with `nested.apkg`, regenerate in WSL; assert collapse hides child and survives reload); `import from the Decks screen shows the result`; `wrong file shows the plain message`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** svelte-check, tsc, vitest, Chromium tests → pass.
- [ ] **Step 4: Commit** `feat(app): decks screen and import`.

### Task 5: Study screen

**Files:**
- Create: `web/public/anki/` (vendored: `reviewer.css`, `js/vendor/mathjax/` as needed by `mathjax.js`, `mathjax.js`; plus `LICENSE-NOTE.md`), `web/src/app/screens/Study.svelte`, `web/src/app/screens/Congrats.svelte`, `web/src/app/card-frame.ts`
- Modify: `web/src/engine/review.ts` (blob URL lifetime per card: `ReviewCard.release()`; decode HTML entities in `src`; no shared module state)
- Test: `web/test/study.browser.test.ts`

**Interfaces:**
- Consumes: `nextCard`, `answer`, `deckCounts` (`review.ts`); `deckTree` (Task 4).
- Produces: `cardDocument(opts: { html: string; css: string; ord: number; night: boolean; fontScale: number; base: string }): string` in `card-frame.ts` — full document with `<link>` to vendored `reviewer.css`, note-type css, `<body class="card card{ord+1} [nightMode night_mode]">`, `<div id="qa" dir="auto">`, MathJax config + script, and a CSP `default-src 'none'; img-src blob: data:; media-src blob: data:; style-src 'unsafe-inline' <base>; font-src blob: data: <base>; script-src <base>` (no inline script; MathJax config lives in a vendored file). The iframe uses `sandbox="allow-scripts"` (no same-origin).
- Study screen: top bar with deck name, Undo (Task 6), menu (Task 6); counts line (new/learn/due, the current card's queue underlined); card frame filling the screen; bottom "Show Answer" (also tapping the card); after reveal four buttons Again/Hard/Good/Easy with interval labels above them (colours red/orange-ish/green/blue as in iOS); the card stays while `answer()` is pending; on failure show the error with "Try again" and keep the card; when no card is left push `Congrats` ("Congratulations! You have finished this deck for now." + studied today line + back to Decks).

- [ ] **Step 1: Failing tests**: `study flow reveals and answers`; `intervals shown above the buttons`; `Arabic card renders right-to-left` (computed `direction` of the qa element is rtl for the Arabic card); `MathJax renders` (generated deck card with `\(x^2\)` → an `mjx-container` exists); `missing and non-ASCII media do not break the card`; `failed answer keeps the card and retry works` (inject a failing transport for one `answerCard` call); `finished deck shows congrats`; `blob URLs of the previous card are revoked`.
- [ ] **Step 2: Implement** (extend `make-test-decks.py` with a MathJax card and a missing-media card in `small.apkg` or a new `features.apkg`; regenerate in WSL).
- [ ] **Step 3: Run** svelte-check, tsc, vitest, Chromium → pass.
- [ ] **Step 4: Commit** `feat(app): study screen`.

### Task 6: Study extras — undo, card menu, sound, tap zones

**Files:**
- Create: `web/src/engine/card-actions.ts`, `web/src/app/screens/CardMenu.svelte`, `web/src/app/screens/CardInfo.svelte`, `web/src/app/settings.svelte.ts` (local settings in `localStorage`: `tapZones: boolean`, `fontScale: number`, `theme: "auto"|"light"|"dark"`, `showIntervals: boolean`)
- Modify: `web/src/app/screens/Study.svelte`, `web/src/engine/review.ts` (AV tags)
- Test: `web/test/study-extras.browser.test.ts`

**Interfaces:**
- Produces (`card-actions.ts`): `undo(): Promise<string | null>` (engine `undo`; returns the undone action name, `null` if nothing to undo) and `canUndo(): Promise<string | null>` (`getUndoStatus`); `setFlag(cardId: bigint, flag: 0|1|2|3|4|5|6|7)`; `toggleMark(noteId: bigint): Promise<boolean>` (tag `marked`); `bury(ids, "card"|"note")`, `suspend(ids, "card"|"note")` (via `buryOrSuspendCards`); `cardInfo(cardId): Promise<CardStatsResponse>`.
- `ReviewCard` gains `questionAv: AvTag[]`, `answerAv: AvTag[]` (blob URLs for `[sound:...]` files via `extractAvTags` on the rendered text; TTS tags ignored with no error).
- Study: Undo button enabled when `canUndo()`; after undo the undone card is shown again. Menu sheet: Flag (7 colours + clear, shown as a coloured strip on the card), Mark (star), Bury card, Bury note, Suspend card, Suspend note, Card info. Sound: question audio plays after the first user gesture on the screen and on reveal for answer audio; a replay button per sound. Tap zones (when on): tap left third = Again, right third = Good, centre = reveal/Good when revealed.

- [ ] **Step 1: Failing tests**: `undo restores the previous card and counts`; `flag shows on the card and persists`; `mark toggles the marked tag`; `bury removes the card from today's queue`; `suspend hides the card from study`; `card info shows added date and reviews`; `sound card has a play button with a blob audio source` (generated deck card with `[sound:beep.mp3]`, a tiny valid mp3 written by the generator); `tap zones answer when enabled and do nothing when disabled`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** svelte-check, tsc, vitest, Chromium → pass.
- [ ] **Step 4: Commit** `feat(app): undo, card menu, sound, tap zones`.

### Task 7: Offline and safe updates

**Files:**
- Create: `web/src/sw.ts` (built to `sw.js` at the base path; replaces `public/coi-sw.js`), `web/scripts/precache-manifest.mjs` (writes the list of built files + a build hash into `dist/sw.js` after `vite build`), `web/src/app/update.svelte.ts`, `web/src/app/ui/UpdateBanner.svelte`
- Modify: `web/src/coi.ts` (register `sw.js`), `web/package.json` build script, `.github/workflows/pages.yml` only if the build command changes
- Test: `web/test/offline.browser.test.ts`

**Interfaces:**
- Service worker: on install, precache every file of the build (including `engine/*.wasm`, worker JS, vendored Anki files) into a cache named by the build hash; on activate, delete old caches; on fetch for same-origin GET: cache-first, falling back to network, and every response it returns (cached or fetched) gets COOP `same-origin` + COEP `require-corp` (+ CORP `same-origin`) headers so isolation works offline. Does not `skipWaiting` on its own.
- `update.svelte.ts`: detects a waiting worker (`registration.waiting` / `updatefound`), exposes `updateReady` and `applyUpdate()` (posts `SKIP_WAITING`, reloads on `controllerchange`). `UpdateBanner` ("Update available — tap to reload") is shown on every screen except Study; the reload never happens while Study is open.

- [ ] **Step 1: Failing tests** (serve the built `dist` with `pages-server.mjs`, no COOP/COEP from the server): `works offline after first load` (load, wait for SW, `context.setOffline(true)`, reload → app opens, crossOriginIsolated true, decks listed, a card can be answered); `update banner waits for study to end` (serve build A, then build B with a different hash; on Study no banner and no reload; back on Decks the banner shows; tap → page reloads on build B, answers kept); `old caches are removed after update`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** `npm run build`, then all suites (`npx vitest run`, `npx playwright test --project=chromium`) → pass.
- [ ] **Step 4: Commit** `feat(app): offline cache and safe updates`.
