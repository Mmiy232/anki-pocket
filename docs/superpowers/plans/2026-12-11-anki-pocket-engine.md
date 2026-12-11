# Anki Pocket — Phase 1: Engine in the Browser — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Anki 26.11's real Rust engine (`rslib`) running in a Web Worker in Safari/Chrome, storing a large collection on OPFS, able to import a >1 GB `.apkg`, show a card and answer it — the spike gate from the spec (§9 step 1).

**Architecture:** A small Rust crate `anki-wasm` wraps `anki::backend::init_backend` / `Backend::run_service_method` behind a C ABI and is built for `wasm32-unknown-emscripten` with pthreads (WASMFS + OPFS backend for files, bundled SQLite via emcc). JS loads it inside a Worker; the page calls `call(methodName, bytes)` which maps names to `(service, method)` indices. Patches to `rslib` live as `.patch` files applied to a pinned 26.11 checkout.

**Tech Stack:** Rust nightly (for `-Z build-std` with atomics) + Emscripten (emsdk latest) in WSL Ubuntu; TypeScript + Vite; Vitest (Node) for engine tests; Playwright (Chromium + WebKit) for browser/OPFS tests; Python `anki` wheel from PyPI (WSL) to generate test decks.

**Spec:** `docs/superpowers/specs/2026-12-11-anki-mobile-web-design.md`

Phase 2 (AnkiMobile-style screens) and Phase 3 (PWA + GitHub Pages) get their own plans after this phase's gate passes; the spec requires the gate first.

## Global Constraints

- Anki upstream pinned to tag `26.11` (commit `3bd448040c3dd432134fa2e0284dd9a703b0b726`), checkout at `/root/src/anki` in WSL.
- Never hold the whole collection or media in memory; never rewrite a whole file after each change (spec §8.3).
- Every answer is committed to SQLite immediately (spec §8.3).
- No sync, no AnkiWeb, no network calls from the engine (spec §4).
- English UI strings only: `BackendInit.preferred_langs = ["en"]`.
- Target: iOS 17+ Safari (WebKit), plus Chromium for development.
- Project root: `C:\Users\asus\Desktop\انكي\anki-pocket\` (WSL: `/mnt/c/Users/asus/Desktop/انكي/anki-pocket`); Cargo target dir in WSL: `/root/build/anki-pocket-target` (keeps builds off `/mnt/c`).
- Git: local commits only; ask the user before the first push to GitHub.
- Licence: AGPL-3.0-or-later for everything in `anki-pocket` (it links rslib).

## Review Focus

1. **App killed mid-write** (iOS kills a backgrounded PWA): reopening must give a consistent collection with every answered card kept → Task 4 test `survives worker termination after answer`.
2. **Storage full during a big import**: clear error, existing collection untouched → Task 5 test `import failure leaves collection intact`.
3. **Same deck imported twice**: no duplicate notes (rslib's update logic must run, not be bypassed) → Task 5 test `reimport adds no duplicates`.
4. **Arabic / RTL card text and non-ASCII media filenames** (e.g. `قلب.jpg`) survive import and render → Task 5 deck generator includes them; Task 6 test asserts them.
5. **Engine error surfaces as an error, not a hang**: a backend error (e.g. collection not open) rejects the JS promise with Anki's message → Task 3 test `backend error rejects with message`.

---

### Task 1: Toolchain and project scaffold

**Files:**
- Create: `anki-pocket/README.md`, `anki-pocket/LICENSE` (AGPL-3.0 text), `anki-pocket/.gitignore`
- Create: `anki-pocket/scripts/env.sh` (sources `/root/src/emsdk/emsdk_env.sh`, `~/.cargo/env`, exports `CARGO_TARGET_DIR=/root/build/anki-pocket-target`, `ANKI_SRC=/root/src/anki`)

- [ ] **Step 1:** In WSL install nightly and the target: `rustup toolchain install nightly --component rust-src`; `rustup target add wasm32-unknown-emscripten --toolchain nightly`.
- [ ] **Step 2:** Verify: `source scripts/env.sh && cargo +nightly --version && emcc -v` → both print versions, no error.
- [ ] **Step 3:** `git init` in `anki-pocket`, add files, commit `chore: scaffold anki-pocket`.

### Task 2: `anki-wasm` crate compiles and opens a collection (Node)

**Files:**
- Create: `anki-pocket/engine/Cargo.toml` (crate `anki-wasm`, `[[bin]]` target so emcc emits `.js` + `.wasm`; depends on `anki = { path = "/root/src/anki/rslib" }`)
- Create: `anki-pocket/engine/src/main.rs`
- Create: `anki-pocket/engine/.cargo/config.toml` (target `wasm32-unknown-emscripten`; rustflags `-C target-feature=+atomics,+bulk-memory,+mutable-globals`; link args `-pthread -sWASMFS -sALLOW_MEMORY_GROWTH -sMODULARIZE -sEXPORT_ES6 -sEXPORT_NAME=createAnkiEngine -sENVIRONMENT=web,worker,node -sEXPORTED_FUNCTIONS=_ap_open,_ap_command,_ap_free,_malloc,_free -sEXPORTED_RUNTIME_METHODS=ccall,cwrap,HEAPU8,HEAPU32 -sPTHREAD_POOL_SIZE=4`; `[unstable] build-std = ["std","panic_abort"]`)
- Create: `anki-pocket/engine/patches/*.patch` (one patch per concern, e.g. `0001-gate-network-sync.patch`) and `anki-pocket/scripts/apply-patches.sh` (resets `/root/src/anki` to the pinned commit, then `git apply` each patch in order)
- Create: `anki-pocket/scripts/build-engine.sh` (apply patches → `cargo +nightly build --release` → copy `anki-wasm.js`/`.wasm` to `anki-pocket/web/public/engine/`)
- Test: `anki-pocket/web/test/engine.node.test.ts`

**Interfaces:**
- Produces (C ABI, `engine/src/main.rs`):
  - `ap_open(init_ptr: *const u8, init_len: usize) -> u32` — decodes `BackendInit`, stores the backend in a global slot, returns `1` on success, `0` on failure.
  - `ap_command(service: u32, method: u32, in_ptr: *const u8, in_len: usize, out_ptr: *mut *mut u8, out_len: *mut usize) -> u32` — returns `0` = ok (output = response bytes), `1` = backend error (output = encoded `BackendError` protobuf).
  - `ap_free(ptr: *mut u8, len: usize)` — frees an output buffer.
  - `fn main() {}` (emscripten keeps the runtime alive via `-sEXIT_RUNTIME=0`, the default).
- Produces: `web/public/engine/anki-wasm.js` exporting default `createAnkiEngine(): Promise<Module>`.

- [ ] **Step 1: Write the failing test** `opens a new collection and lists the Default deck`: load the module in Node, `ap_open` with `BackendInit{preferred_langs:["en"]}`, call `CollectionService.OpenCollection` with `collection_path="/tmp/t/collection.anki2"`, `media_folder_path="/tmp/t/collection.media"`, `media_db_path="/tmp/t/collection.media.db2"`, then `DecksService.GetDeckNames` → expect a name `"Default"`. (Service/method indices for this test come from the generated map in Task 3; until then hard-code them from `/root/src/anki/out` generated Python `_backend_generated.py` or the rslib build's generated `backend.rs`.)
- [ ] **Step 2:** Run `npx vitest run test/engine.node.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Write `main.rs` and run `scripts/build-engine.sh`. For each compile error in rslib's dependency tree, prefer in order: (a) a cargo feature change, (b) a `#[cfg(not(target_os = "emscripten"))]` gate in rslib recorded as a patch, (c) a stub returning `AnkiError::invalid_input("not supported in Anki Pocket")`. Network/sync (`reqwest`, `axum`, `hyper`, `tower-http`, sync HTTP server, AnkiWeb/AnkiHub/GitHub services) are gated out; their service methods return that error. Keep each patch to one concern.
- [ ] **Step 4:** Run the test → PASS.
- [ ] **Step 5:** Commit `feat(engine): build rslib for wasm32-unknown-emscripten`.

**Decision point (spec §9 gate):** if rslib cannot compile for emscripten after the network/sync gating plus at most a handful of further targeted patches, stop and report to the user with the list of blockers; do not continue to Task 3.

### Task 3: Method-name map and Worker client

**Files:**
- Create: `anki-pocket/engine/gen-methods/` (tiny host-side Rust bin using `anki_proto_gen` against the same descriptor set rslib's build uses) emitting `web/src/engine/methods.json`: `{ "<camelCaseMethod>": [serviceIndex, methodIndex] }` for every backend method — same naming the SvelteKit pages POST to `/_anki/<method>`.
- Create: `anki-pocket/web/package.json`, `web/tsconfig.json`, `web/vite.config.ts` (dev server sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`)
- Create: `web/src/engine/worker.ts` — loads `createAnkiEngine`, handles `{id, method, input}` messages.
- Create: `web/src/engine/client.ts`
- Create: `web/src/engine/proto/` — TS protobuf classes generated from `/root/src/anki/proto` with `@bufbuild/protoc-gen-es` (same generator Anki's `ts/` uses).
- Test: `web/test/client.node.test.ts`

**Interfaces:**
- Consumes: C ABI from Task 2.
- Produces (`client.ts`):
  - `openEngine(): Promise<void>` — starts the Worker and calls `ap_open` with `preferred_langs:["en"]`.
  - `call(method: string, input: Uint8Array): Promise<Uint8Array>` — rejects with `EngineError` (fields `kind: number` from `BackendError.kind`, `message: string`).
  - `class EngineError extends Error { kind: number }`

- [ ] **Step 1: Write the failing tests**: `call("getDeckNames") returns Default`; `backend error rejects with message` (call `getDeckNames` before opening a collection → rejects `EngineError` whose `message` contains `"collection"`); `unknown method name rejects` (`call("noSuchMethod")` → rejects with message `"unknown method: noSuchMethod"`).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement gen-methods, worker, client.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(engine): method map and worker client`.

### Task 4: Collection on OPFS, survives reloads and kills

**Files:**
- Create: `web/src/engine/storage.ts`
- Modify: `engine/src/main.rs` — add `ap_mount_opfs() -> u32` that creates a WASMFS OPFS backend (`wasmfs_create_opfs_backend`) and mounts it at `/anki` (returns `0` ok).
- Create: `web/spike.html` + `web/src/spike.ts` (bare test page: buttons/console only)
- Test: `web/test/storage.browser.test.ts` (Playwright, projects `chromium` and `webkit`)

**Interfaces:**
- Produces (`storage.ts`):
  - `COLLECTION_DIR = "/anki"`; paths `/anki/collection.anki2`, `/anki/collection.media`, `/anki/collection.media.db2`.
  - `openCollection(): Promise<void>` — `navigator.storage.persist()`, mount OPFS, `openCollection` RPC with those paths (creates a new collection if absent).
  - `closeCollection(): Promise<void>` — `closeCollection` RPC with `downgrade_to_schema11: false`.
  - `storageUsage(): Promise<{usedBytes: number, quotaBytes: number}>` — from `navigator.storage.estimate()`.

- [ ] **Step 1: Write the failing tests**: `note persists across reload` (open, add a Basic note with front `"hello"`, reload page, open, search `"hello"` → 1 card); `survives worker termination after answer` (add note, answer its card Good, `worker.terminate()` without closing, reopen → card's `reps == 1`); `no full-file rewrite` (after opening a collection seeded with 50 MB of notes, answering one card writes < 1 MB to OPFS — measure via `storageUsage` delta or OPFS file mtimes/sizes of the `-wal`/journal).
- [ ] **Step 2:** Run `npx playwright test storage` → FAIL.
- [ ] **Step 3:** Implement. SQLite journal mode stays whatever rslib sets (WAL on OPFS via WASMFS); if WAL fails under WASMFS, patch rslib to `journal_mode=DELETE` for emscripten as one patch.
- [ ] **Step 4:** Run on chromium and webkit → PASS.
- [ ] **Step 5:** Commit `feat(engine): collection on OPFS`.

### Task 5: Streaming import of a large `.apkg`

**Files:**
- Create: `anki-pocket/scripts/make-test-decks.py` (runs in WSL with `pip install anki==26.11` in a venv) producing `testdata/small.apkg` (20 notes) and `testdata/big.apkg` (20 000 notes, 3 000 images ≈ 1.2 GB; includes Arabic front text `"ما هو القلب؟"` and media named `قلب.jpg`). `testdata/` is git-ignored.
- Create: `web/src/engine/importer.ts`
- Test: `web/test/import.browser.test.ts`

**Interfaces:**
- Consumes: `call`, `openCollection` (Tasks 3–4).
- Produces (`importer.ts`):
  - `importPackage(file: File, onProgress: (p: {phase: "copy"|"import", done: number, total: number}) => void): Promise<{notesAdded: number, notesUpdated: number}>` — streams `file.stream()` into OPFS `/anki/import/<name>` in chunks (no full read into memory), then calls `importAnkiPackage` with that path and default options, then deletes the temp file (also on failure).

- [ ] **Step 1: Write the failing tests**: `imports small deck` (notesAdded == 20); `reimport adds no duplicates` (second import → notesAdded == 0); `imports big deck without exhausting memory` (webkit + chromium; `performance.measureUserAgentSpecificMemory` where available or Worker heap size via `HEAPU8.length` stays < 512 MB; all 3 000 media files exist in OPFS); `import failure leaves collection intact` (import a truncated `big.apkg` → rejects `EngineError`; note count unchanged; temp file removed).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. If rslib's importer reads the whole zip into memory, patch it to read through a file handle (one patch).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(engine): streaming apkg import`.

### Task 6: Show a card and answer it

**Files:**
- Create: `web/src/engine/review.ts`
- Modify: `web/src/spike.ts` — show question/answer HTML in a sandboxed iframe, four answer buttons with interval labels.
- Test: `web/test/review.browser.test.ts`

**Interfaces:**
- Consumes: `call` (Task 3), `importPackage` (Task 5).
- Produces (`review.ts`):
  - `nextCard(deckId: bigint): Promise<{card: QueuedCard, questionHtml: string, answerHtml: string, css: string, intervals: [string, string, string, string]} | null>` — `setCurrentDeck` + `getQueuedCards{fetch_limit:1}` + `renderExistingCard` + `describeNextStates`.
  - `answer(card: QueuedCard, rating: 0|1|2|3): Promise<void>` — `answerCard` with the matching `states`, `rating`, `answered_at_millis`, `milliseconds_taken`.
  - `deckCounts(deckId: bigint): Promise<{newCount: number, learnCount: number, reviewCount: number}>` — from `getQueuedCards` counts.

- [ ] **Step 1: Write the failing tests**: `answering Good moves the card on` (after import of small deck: `deckCounts.newCount` 20 → 19, card `reps == 1`); `renders Arabic text and media` (question HTML contains `"ما هو القلب؟"` and an `<img>` whose blob URL loads `قلب.jpg` with naturalWidth > 0); `intervals labels non-empty` (four strings, e.g. `"<1m"`).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Media URLs: rewrite `src="name"` to blob URLs read from OPFS `/anki/collection.media/name` (main-thread `navigator.storage.getDirectory()`), revoked when the card changes.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(engine): review a card`.

### Task 7: Gate check on a real iPhone

**Files:**
- Create: `web/public/coi-sw.js` (service worker adding COOP/COEP headers so `SharedArrayBuffer` works on GitHub Pages)
- Create: `.github/workflows/pages.yml` (build `web/` → deploy `dist/` to Pages)

- [ ] **Step 1:** Ask the user before creating the GitHub repo `anki-pocket` (public) and pushing; then push and enable Pages.
- [ ] **Step 2:** Verify on desktop: open the Pages URL in the browser pane → spike page loads, `crossOriginIsolated === true`.
- [ ] **Step 3:** User on iPhone (iOS 17+): open URL, Add to Home Screen, import a real big deck from Files, answer 5 cards, force-quit, reopen → the 5 answers are kept. Record result in `docs/superpowers/plans/2026-12-11-anki-pocket-engine.md` under "Gate result".
- [ ] **Step 4:** Commit `chore: phase 1 gate`.

## Gate result

**Passed on 2026-12-11** on the user's iPhone (iOS 17+ Safari, installed to the Home Screen) from https://mmiy232.github.io/anki-pocket/:
- `crossOriginIsolated: true` through the COI service worker; storage quota about 2.6 GB.
- A real Anki deck imported from the Files app.
- 5 cards answered, the app force-quit and reopened: every answer was kept.

An earlier failed import ("invalid Zip archive: Could not find EOCD") was a non-Anki file picked by mistake, not an engine fault. Phase 2 should reject such files with a plain message.

## Carried into Phase 2

From the Phase 1 reviews, still to do:
- Storage layer: retry the collection open with backoff, and hold a Web Lock so only one tab or engine owns the collection.
- One "engine died" path: restart the engine automatically after an abort (for example thread-pool exhaustion), rejecting pending calls.
- Study screen: keep the card on screen until `answer()` succeeds, and test a retry after failure.
- Media: tie blob URL lifetime to each card; decode HTML entities in `src`; serve media through the service worker.
- Card iframe: add a CSP (`default-src 'self' blob: data:`) once reviewer scripts run in it.
- Import: reject a picked file that is not an Anki package with a plain message.
- Backups: do not use rslib `createBackup` on big collections (it reads the whole file into memory); export to Files instead. A real export must reopen the collection afterwards.
- Size: ship English-only translations to cut the first download.
- Offline: merge the COI service worker into a caching service worker (Phase 3).
- Repo: decide how to store engine builds (each rebuild adds about 23 MB to public history).
