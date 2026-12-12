# Anki Pocket — Phase 2b: Card-making foundation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user make and edit flashcards on the iPhone, manage decks (create, rename/move, delete), back up and restore the whole collection, and let Claude produce decks for them as `.apkg` files that update cleanly on re-import.

**Architecture:** New engine wrappers in `web/src/engine/notes.ts` and `decks.ts` over rslib's own note/deck/import-export methods (no SQL of our own). New Svelte screens: `EditNote.svelte` (Add tab and Edit from Study/Browse), deck sheets on the Decks screen, Backup/Restore rows in Settings. A Python script `scripts/make-deck.py` (WSL venv, `anki==26.11`) builds Claude-made decks.

**Tech Stack:** Svelte 5, Vite, TypeScript, `@bufbuild/protobuf`, Vitest (node), Playwright (Chromium; WebKit `test.fixme` on Windows); Python 3 + `anki==26.11` in WSL for `make-deck.py`.

**Spec:** `docs/superpowers/specs/2026-12-11-anki-pocket-phase2-design.md` (Add/Edit, deck management, export/backup, Claude decks) and `docs/superpowers/specs/2026-12-11-anki-pocket-pdf-cards-design.md` (Order step 2, decisions 9 and 10). The Phase 1 spec `2026-12-11-anki-mobile-web-design.md` stays binding.

## Global Constraints

- Anki pinned to 26.11 (commit `3bd448040c3dd432134fa2e0284dd9a703b0b726`); rslib changes only as new patches in `engine/patches/` (one concern each), engine rebuilt with `scripts/build-engine.sh`, refreshed `web/engine-dist/` committed with the change.
- English UI only. Field editors and card content use `dir="auto"` so Arabic is right-to-left.
- Never hold the whole collection or all media in memory; never lose an answer or a saved note; adding a note never rewrites the collection (engine `addNote` / `addMediaFile` only).
- No network calls from the engine or the app; no AI, no cloud. The user's decks are never committed (`testdata/`, `decks-out/` git-ignored).
- All URLs go through `import.meta.env.BASE_URL` (Pages serves at `/anki-pocket/`).
- The study-screen guarantees stay: card frame never navigates, per-render token, the update reload never fires while Study or an import (or a restore/backup) runs — extend `updates.hold` reasons for new long operations.
- Destructive actions (delete deck, delete note, restore) need an explicit confirmation sheet naming what is lost; restore makes an automatic backup first.
- Target iOS 17+ Safari; tests run in Chromium; WebKit cases stay `test.fixme` on Windows.
- From Git Bash: `export MSYS_NO_PATHCONV=1` before `wsl -d Ubuntu -- ...` with `/root` paths. LF line endings. Local commits only; never push.
- Licence AGPL-3.0-or-later.

## Review Focus

1. **Cloze note saved with no `{{c1::…}}`** → Save is refused with a plain message ("Add at least one cloze"), nothing is added → Task 2 test `cloze without a cloze is refused`.
2. **Text pasted from another app (rich HTML, styles, scripts, images by URL)** → the field keeps only safe basic formatting (b, i, u, br, div/p, lists, sub/sup, local `<img src="name">`), no script/style/event attributes/remote URLs → Task 2 test `pasted html is cleaned`.
3. **Deleting a parent deck or the deck being studied** → the confirmation names the total card count including subdecks; afterwards the deck list and counts are right and Study for that deck closes cleanly → Task 3 test `delete parent deck removes subdecks after confirmation`.
4. **The app is killed in the middle of a restore** → on the next launch a collection opens (the old one or the restored one, never none) and the automatic backup file exists in Settings → Backups → Task 4 test `restore interrupted leaves an openable collection`.
5. **Claude re-sends an updated deck file** → importing it updates the same notes (changed fields, new cards added) with no duplicates and keeps review history → Task 5 test `re-importing an updated Claude deck updates notes in place`.

---

### Task 1: Engine wrappers — notes, note types, tags, media, deck management

**Files:**
- Create: `web/src/engine/notes.ts`
- Modify: `web/src/engine/decks.ts`
- Test: `web/test/notes.browser.test.ts`, `web/test/notes.node.test.ts`

**Interfaces:**
- Consumes: `call(method, bytes)` from `client.ts`; protobuf types in `web/src/engine/proto/anki/*_pb.ts`; method names in `methods.json` (all of these exist: `getNotetypeNamesAndCounts`, `getNotetype`, `defaultsForAdding`, `newNote`, `addNote`, `getNote`, `updateNotes`, `noteFieldsCheck`, `clozeNumbersInNote`, `allTags`, `completeTag`, `addMediaFile`, `removeNotes`, `getDeckNames`, `addDeck`/`newDeck`, `renameDeck`, `reparentDecks`, `removeDecks`).
- Produces (`notes.ts`):
  - `interface NotetypeInfo { id: bigint; name: string; fields: string[]; isCloze: boolean }`
  - `listNotetypes(): Promise<NotetypeInfo[]>`
  - `addingDefaults(homeDeckId?: bigint): Promise<{ notetypeId: bigint; deckId: bigint }>`
  - `interface NoteDraft { notetypeId: bigint; deckId: bigint; fields: string[]; tags: string[] }`
  - `checkDraft(draft): Promise<"ok" | "empty" | "duplicate" | "missingCloze" | "notetypeNotCloze" | "fieldNotCloze">` (engine `noteFieldsCheck`)
  - `addNote(draft): Promise<{ noteId: bigint; cardCount: number }>`
  - `loadNote(noteId): Promise<{ noteId: bigint; notetypeId: bigint; fields: string[]; tags: string[] }>`
  - `saveNote(noteId, fields, tags): Promise<void>` (engine `updateNotes`, `skipUndoEntry: false`)
  - `deleteNotes(noteIds: bigint[]): Promise<number>`
  - `allTags(): Promise<string[]>`; `completeTags(prefix: string, limit = 10): Promise<string[]>`
  - `addImage(file: Blob, preferredName: string): Promise<string>` — returns the stored media file name (engine `addMediaFile`, which de-duplicates by content); rejects files over 20 MB with a typed `MediaTooLargeError`.
- Produces (`decks.ts`, added): `listDeckNames(): Promise<{ id: bigint; name: string }[]>` (skips empty filtered decks), `createDeck(name: string): Promise<bigint>`, `renameDeck(id, newName): Promise<void>` (full `::` path; moving = renaming the path), `deleteDecks(ids): Promise<number>` (cards removed), `deckCardCount(id, includeChildren = true): Promise<number>` (engine search `deck:"name"` count via `searchCards`).
- Every write goes through the engine (undoable where rslib makes it undoable); no direct SQL.

- [ ] **Step 1: Failing tests** — node: `checkDraft maps every NoteFieldsCheckResponse state`, `addImage refuses files over 20 MB`; browser (engine in Chromium, empty collection): `adds a Basic note and finds it`, `adds a Cloze note with two clozes → two cards`, `edits a note's fields and tags`, `duplicate first field is reported`, `addImage stores a picture and the note shows it` (field `<img src="returned-name">` renders via review.ts), `create, rename (move under a parent), and delete a deck`, `deckCardCount includes subdecks`.
- [ ] **Step 2: Implement** `notes.ts` and the `decks.ts` additions.
- [ ] **Step 3: Run** `npx tsc --noEmit`, `npx vitest run`, `npx playwright test --project=chromium test/notes.browser.test.ts` → pass.
- [ ] **Step 4: Commit** `feat(engine): notes, note types, tags, media and deck management`.

### Task 2: Add / Edit note screen

**Files:**
- Create: `web/src/app/screens/EditNote.svelte`, `web/src/app/screens/PickerSheet.svelte`, `web/src/app/editor/field-editor.svelte`, `web/src/app/editor/clean-html.ts`, `web/src/app/editor/cloze.ts`
- Modify: `web/src/app/App.svelte` (Add tab → `EditNote` in add mode; route `editNote` with `noteId`), `web/src/app/screens/CardMenu.svelte` + `Study.svelte` (menu item "Edit Note" → push `editNote`; when it pops, Study re-renders the current card with the saved fields), `web/src/app/settings.svelte.ts` (sticky last note type + deck)
- Test: `web/test/edit-note.browser.test.ts`, `web/test/clean-html.node.test.ts`, `web/test/cloze.node.test.ts`

**Interfaces:**
- Consumes: Task 1 `notes.ts` and `listDeckNames`; `nav` push/pop; `Sheet`; `updates.hold`.
- Produces: `cleanHtml(html: string): string` (allow-list: `b strong i em u sub sup br div p ul ol li span[dir] img[src]` where `src` is a bare media file name — no scheme, no slash; everything else unwrapped to its text; attributes other than `dir`/`src` dropped); `wrapCloze(html: string, selStart: number, selEnd: number, n: number): string` and `nextClozeNumber(fields: string[]): number`.
- Screen: nav title "Add" (or "Edit"), Cancel / Save. Rows: Type (note type picker sheet), Deck (deck picker sheet, searchable, shows full `::` paths), then one editor per field labelled with the field name, then Tags (chips + text input with `completeTags` suggestions). Toolbar above the keyboard / under the focused field: B, I, U, Cloze `[…]` (new number; long-press or second button = same number), Image (file input `accept="image/*"` → `addImage` → inserts `<img src="name">`). Editors are `contenteditable` with `dir="auto"`; paste is intercepted and inserted through `cleanHtml`. Save: `checkDraft` → plain messages ("The first field is empty", "This note already exists in the collection — save anyway?" (allowed), "Add at least one cloze", ...), then `addNote` → small toast "Added" and the form clears its fields (keeps type, deck and tags, like Anki). Edit mode loads the note and Save calls `saveNote`. Cancel with unsaved text asks "Discard changes?". The Add tab remembers the last note type and deck (settings) and, when opened from a deck's menu (Task 3), starts with that deck.

- [ ] **Step 1: Failing tests** — node: `cleanHtml` cases (script/style removed, `onclick` dropped, `https://` img dropped, `<img src="a b.png">` kept, Arabic text and `dir` kept, nested spans unwrapped); `wrapCloze` and `nextClozeNumber` cases. Browser: `add a Basic note from the Add tab` (fields typed, deck chosen → deck count +1), `cloze without a cloze is refused`, `cloze button wraps the selection and the note gets two cards`, `pasted html is cleaned`, `duplicate warning allows saving anyway`, `image from Photos is stored and shown in the field`, `Edit Note from the study menu saves and the card shows the change`, `Arabic typed in a field displays right to left on the card`, `last note type and deck are remembered`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** `npm run check:svelte`, `npx tsc --noEmit`, `npx vitest run`, `npx playwright test --project=chromium` → pass. Save iPhone-viewport (390×844) screenshots of the Add screen (light and dark) and the deck picker to the plan workspace.
- [ ] **Step 4: Commit** `feat(app): add and edit notes`.

### Task 3: Deck management on the Decks screen

**Files:**
- Create: `web/src/app/screens/DeckMenu.svelte`, `web/src/app/screens/DeckNameSheet.svelte`, `web/src/app/screens/ConfirmSheet.svelte`
- Modify: `web/src/app/screens/Decks.svelte`, `web/src/app/screens/Study.svelte` (closes cleanly if its deck disappears)
- Test: `web/test/deck-manage.browser.test.ts`

**Interfaces:**
- Consumes: Task 1 deck functions; Task 2 `editNote` route (add mode with a starting deck).
- Decks screen: nav bar gets a "+" (New Deck) next to Import. Each row gets a "…" button and long-press → `DeckMenu` sheet: Add Cards (Add screen with this deck), New Subdeck, Rename, Delete. `DeckNameSheet` (text field, Save disabled when empty or the name already exists; `::` allowed to move; trims spaces around `::`). Delete → `ConfirmSheet` "Delete “Name”? This removes N cards (including subdecks) and their review history." with a red Delete button; after delete an "Undo" toast for 5 s calls the engine's undo only if its next undo is the deck removal (reuse `study-undo.ts`'s name-check idea: op name from `getUndoStatus`). The Default deck (id 1) shows Rename but Delete is hidden when it is the only deck. Counts refresh after each change.

- [ ] **Step 1: Failing tests**: `new deck appears in the list`, `rename moves a deck under a parent`, `name already taken is refused`, `delete parent deck removes subdecks after confirmation`, `undo after delete brings the deck and its cards back`, `Add Cards from the deck menu starts in that deck`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** check:svelte, tsc, vitest, Chromium suite → pass. Screenshot the deck menu and the delete confirmation (390×844).
- [ ] **Step 4: Commit** `feat(app): create, rename and delete decks`.

### Task 4: Backup and restore (`.colpkg`)

**Files:**
- Create: `web/src/engine/backup.ts`, `web/src/app/screens/Backups.svelte`
- Modify: `web/src/engine/worker.ts` / `storage.ts` (export/import paths, reopen), `web/src/app/screens/Settings.svelte` (rows "Back Up Now", "Backups…", "Restore from File…"), `web/src/app/update.svelte.ts` callers (hold `backup` / `restore`)
- Test: `web/test/backup.browser.test.ts`

**Interfaces:**
- Consumes: `call`; `openCollection`/`closeCollection` in `storage.ts`; session restart path; OPFS via WASMFS at `/anki`.
- Produces (`backup.ts`): `backupNow(): Promise<{ name: string; bytes: number }>` — engine `exportCollectionPackage` (include media, `legacy: false`) to `/anki/backups/anki-pocket-YYYY-MM-DD-HHMM.colpkg`, then reopen the collection; keeps the newest 5 backups (deletes older ones). `listBackups(): Promise<{ name: string; bytes: number; date: Date }[]>`. `backupFile(name): Promise<File>` — a disk-backed `File` from OPFS (`FileSystemFileHandle.getFile()`), never read into memory. `restoreFrom(file: File, onProgress): Promise<void>` — checks the zip header and that it holds `collection.anki21b` (or `.anki21`/`.anki2`), makes an automatic backup first (`auto-before-restore-…colpkg`), copies the picked file into OPFS in chunks (reuse importer's chunked copy), closes the collection, runs engine `importCollectionPackage` (collection path, media folder, media db), reopens; on any failure reopens the old collection (still intact if rslib failed before replacing) and reports the error.
- Settings: "Back Up Now" → spinner → share sheet (`navigator.share({ files: [file] })` when `navigator.canShare` allows it, else a download link); "Backups…" → list with size/date, tap → share, swipe/… → delete (confirm); "Restore from File…" → file picker (`.colpkg`) → `ConfirmSheet` "Replace your whole collection with this backup? A backup of the current collection is made first." → progress → done. Update reloads are held while a backup or restore runs.

- [ ] **Step 1: Failing tests**: `backup now creates a colpkg that restores the same decks and review history` (study a card, back up, add a note, restore the backup → the note is gone, the review is kept); `only the newest 5 backups are kept`; `restore refuses a file that is not a collection package`; `restore makes an automatic backup first`; `restore interrupted leaves an openable collection` (kill the engine Worker / reload the page during `importCollectionPackage` via a test hook, reopen → collection opens, auto backup listed); `the update banner waits while a backup runs`.
- [ ] **Step 2: Implement.** If rslib's `importCollectionPackage` on WASMFS needs a fix, add it as a new `engine/patches/000N-*.patch` and rebuild.
- [ ] **Step 3: Run** check:svelte, tsc, vitest, full Chromium + pages-chromium suites → pass.
- [ ] **Step 4: Commit** `feat(app): back up and restore the collection`.

### Task 5: Claude-made decks — `scripts/make-deck.py`

**Files:**
- Create: `scripts/make-deck.py`, `scripts/deck-example.json`, `docs/claude-decks.md`
- Test: `web/test/claude-deck.browser.test.ts` (decks built by the script into `testdata/` during the test setup step, documented command)

**Interfaces:**
- Input JSON: `{ "deck": "Surgery::Hernia", "cards": [ { "id": "hernia-001", "type": "basic" | "reverse" | "cloze", "front": "...", "back": "...", "text": "...{{c1::...}}...", "extra": "...", "tags": ["surgery"], "images": ["path/to/local.png"] } ] }`. HTML allowed in fields; images referenced in fields by file name are added to the package media.
- Output: `decks-out/<deck-name>.apkg` (git-ignored), built with `anki==26.11` in the WSL venv (`/root/venv-anki/bin/python`). Note GUID = a stable hash of `deck name + card id` so a re-built file updates the same notes; note types are Anki's stock Basic / Basic (and reversed card) / Cloze so they merge with existing ones. Command: `python scripts/make-deck.py input.json [--out decks-out/]`; validates input (unique ids, cloze cards contain a cloze, image files exist) with plain error messages.
- `docs/claude-decks.md`: how Claude makes a deck for the user (write JSON → run script → SendUserFile the `.apkg` → user imports in the app), and that files are never committed or put on Pages.

- [ ] **Step 1: Failing tests**: `claude deck imports with the right cards` (basic, reverse → 2 cards, cloze with c1+c2 → 2 cards, image shows); `re-importing an updated Claude deck updates notes in place` (build v1, import, answer a card, build v2 with one field changed and one card added, import → same note count +1, changed field shown, review history kept); `bad input gives a plain error` (script exit code and message).
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** the script in WSL, vitest, the new browser test → pass.
- [ ] **Step 4: Commit** `feat(scripts): make-deck.py for Claude-made decks`.
