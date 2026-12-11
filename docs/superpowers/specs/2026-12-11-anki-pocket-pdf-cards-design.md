# Anki Pocket — PDF to flashcards (offline, no AI) — design

Source: the user's "Anki Pocket – Updated Technical Specification" (parts 1 and 2, 2026-12-11), restated here with the decisions needed to build it. Builds on the Phase 2 design (`2026-12-11-anki-pocket-phase2-design.md`) and the Phase 1 spec, which stay binding.

## Intent
The user (a medical student) studies from PDF booklets. They want to open a PDF on the iPhone, read the original pages, select text, images or tables themselves, and turn them into Anki cards that are scheduled by the real Anki engine (FSRS) — fully offline, with no AI and no cloud.

## Non-negotiable (from the user)
- No AI models, no external AI APIs, no cloud processing; no cloud dependency at any stage.
- iPhone-first, Safari PWA.
- A PDF is processed once; reopening it never processes it again.
- The user chooses the content of every card; every generated card stays editable before saving.
- The Anki engine, deck import, FSRS scheduling and review history are preserved.

## Decisions (controller rulings; the user can override)
1. **Where things live.** The Anki collection (SQLite on OPFS, run by the engine) stays the only home of notes, cards, decks, scheduling and review history — the spec's §6 requires it, and a second copy in IndexedDB would drift and could lose progress. **IndexedDB** holds the PDF library only: `documents`, `pages`, `textBlocks`, `images`, `tables`, `processing` (status per document and page), and `cardSources` (note id → source) as a lookup index. The spec's suggested `Flashcards`, `Decks`, `ReviewHistory` entities are served by the engine.
2. **Source tracking survives backups.** Cards made from a PDF use Anki Pocket note types (`Pocket Basic`, `Pocket Cloze`; image occlusion uses Anki's own `Image Occlusion` note type) that have a `Source` field holding `doc id · page · coordinates · created` plus the original text, so a `.colpkg` backup or a desktop sync of the file keeps it. Images used on cards are copied into Anki's media folder, so cards keep working even if the PDF is deleted. "Go to source" opens the PDF reader at that page and highlights the region.
3. **PDF engine: pdf.js** (Mozilla, Apache-2.0), bundled and cached offline. It gives text with coordinates, page rendering, and the image operators. Runs in a Worker.
4. **Processing once, incrementally.** Import hashes the file (SHA-256, streamed) → duplicate check → stores the original PDF blob → processes page by page (text blocks with boxes, embedded images as PNG/JPEG blobs with boxes, a page preview JPEG at reading resolution plus a small thumbnail, detected tables) — each page in its own transaction, with `processing` recording the last finished page. An interrupted import resumes at the next page. The document is marked `ready` only after every page's assets are written. Never more than one page's images in memory.
5. **Tables** are detected from text positions (rows by baseline, columns by aligned x-gaps, ≥2×2 cells); a detected table is stored as cells with boxes. "Where technically possible" — undetected tables can still be selected as a region and saved as an image card.
6. **OCR (scanned pages)** — confirmed by the user 2026-12-11: optional, off by default, on-device only, runs only when the user taps "Recognise text" on a scanned page: Tesseract (WASM) with English and Arabic data served from the app's own site and cached offline; runs only when the user taps "Recognise text" on a page without a text layer. Honest note for the user: Tesseract's recogniser is a small trained network that runs entirely on the phone; nothing leaves the device.
7. **Reader.** Pages shown from the stored previews with a transparent text layer from the stored text blocks, so native iOS text selection works on the original page. Tap an image to select it; tap a detected table to select it; a "Select area" tool for any rectangle (crop). Page list with thumbnails, search in the document's text.
8. **Card creation from a selection** (always opens an editable form before saving): text → Basic (Q/A; selection pre-filled into Back or Front, user chooses), Cloze (selected words become `{{c1::…}}`, more clozes possible), Image card (the page region rendered as an image), Add to existing card (append to a field of a card made from this document, picked from a list); image → Image question (image on front, user types the answer), Image Occlusion (draw rectangles over the image → Anki `Image Occlusion` note via the engine's `addImageOcclusionNote`), Crop and save (crop then image card); table → Table card (whole table as HTML), Select rows / Select columns (chosen rows/columns only). Deck picker and tags on every form.
9. **Adding never rewrites the collection.** Notes go in with the engine's `addNote`/`addImageOcclusionNote`; media with `addMediaFile`; SQLite WAL appends only (Phase 1 test pattern).
10. **Backup and restore.** Settings → Backup exports a `.colpkg` (collection, media, review history) to Files via the share sheet, from a disk-backed file (no full copy in memory); Restore imports a `.colpkg` after a confirmation and an automatic backup of the current collection. PDF library backup is a separate optional export (PDFs + processed data) — not required for cards to work.
11. **Image occlusion in the reviewer.** The card frame loads Anki 26.11's `reviewer.js` (vendored) so Anki's own image-occlusion display code runs for IO cards.

## Order
1. Finish Phase 2a (study extras, offline + updates).
2. **Card-making foundation:** Add/Edit note screen, deck create/rename/delete, backup/restore `.colpkg` — needed by everything after and by the user now (to delete a deck imported without progress).
3. **PDF library:** import pipeline, IndexedDB store, resume after interruption, reader with text selection and page navigation.
4. **Cards from PDF:** text (Basic, Cloze, Add to existing, region image), images (image question, crop), tables, image occlusion editor + reviewer support, source tracking and "Go to source".
5. Optional OCR.
6. Remaining Phase 2 screens: browse, deck options, stats, settings polish.
Each step ends with tests, review, publish to Pages, and the user's iPhone check; the spec's ten acceptance tests are the gate after step 4 (OCR after step 5).

## Acceptance (from the user, unchanged)
Import a PDF; process it once; close and reopen; the document is immediately available; paragraph → Basic; sentence → Cloze; original image → Image card; Image Occlusion card; card → original page; restart Safari → all cards and media remain.

## Left to the builder
Exact IndexedDB schema and indexes, preview resolution (balance sharpness and storage; target ~150 dpi preview, ~30 KB thumbnail), table-detection thresholds, the occlusion editor's look, worker split.
