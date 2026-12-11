#!/usr/bin/env python3
r"""Make the test decks for the import tests (Task 5) and later tasks.

Writes into OUT_DIR (default: <repo>/testdata, which is git-ignored):
- small.apkg: deck "Pocket Small", 20 Basic notes, 5 images (one is قلب.jpg)
- big.apkg:   deck "Pocket Big", 20 000 Basic notes, 3 000 images, about 1.2 GB
- nested.apkg: subdecks, no media, with scheduling (for the deck list tests):
    Pocket Nested                     (no cards of its own)
    Pocket Nested::Child              3 new notes
    Pocket Nested::Child::Grandchild  2 new notes
    Pocket Nested::Later              2 notes studied (Easy): nothing due today
- progress.apkg: deck "Pocket Progress" with learning progress, exported with
  scheduling and deck options (as a user moves their own decks from Anki desktop):
    8 Basic notes: 5 studied (answered Easy, so they have reviews in the review log),
    3 of those due again today, 2 due in days; 3 still new. The deck's options
    "Pocket Progress" allow 2 new cards a day. Imported with its progress and options
    it shows 2 new, 0 learning, 3 due; without them, 8 new.
- links.apkg: deck "Pocket Links", 10 Basic notes whose cards try to leave the app (the
  card frame must stay on the card), new in this order:
    1. a link: `Source: <a href="https://example.com/source">example.com</a>`
    2. `Refresh card<meta http-equiv="refresh" content="0;url=https://example.com/refresh">`
    3. the same with the attribute value written with an entity (`http-equiv="&#114;efresh"`)
    4. `Base card<base href="https://example.com/base/"><a href="#x">Jump</a>` and `<p id="x">`:
       an in-card link that a <base> would turn into a link to another site
    5. `Bare anchor card <a>Plain</a>`: an <a> without href is text (a tap on it is a tap)
    6. `Use card` with an SVG link reached only through a <use> instance (a click on it
       is retargeted to the <use>, not the <a>)
    7. `Checkbox card <input type="checkbox" id="tick"><label for="tick">Tick</label>`:
       a form control of the card keeps working
    8-10. SVG links reached through a <use> of a <use> (or of a <g> holding a <use>),
       inside a form control whose own click default the card needs: `Nested use card`
       (in <details open><summary>), `Group use card` (in <button>), `Label use card`
       (in <label>). The click lands on the outer <use>; the frame must still not navigate
- features.apkg: deck "Pocket Features", 4 Basic notes for the study screen, new in
  this order (front / back):
    1. Arabic: "ما هي الرئة؟" / "الرئة تنقل الأكسجين إلى الدم."
    2. MathJax: "What is \(x^2\) when x = 3?" / "\(x^2 = 9\)" and a display "\[\sqrt{81} = 9\]"
    3. A missing picture: `Missing picture<br><img src="missing.png">` (no such file)
    4. A non-ASCII picture name written with an entity:
       `Café picture<br><img src="café &amp; crème.png">` (the file is "café & crème.png")
- sound.apkg: deck "Pocket Sound", 4 Basic notes for the study screen's sound (Task 6),
  new in this order (front / back):
    1. "Sound card[sound:beep.mp3]" / "Sound answer[sound:chime.mp3]"
    2. "[sound:beep.mp3]" (a sound only) / "Sound only answer"
    3. "TTS card [anki:tts lang=en_US]Hello[/anki:tts]" / "TTS answer" (text to speech: ignored)
    4. "Missing sound card[sound:missing.mp3]" (no such file) / "Missing sound answer"
  beep.mp3 and chime.mp3 are tiny valid MP3 files: frames of silence (MPEG-1 Layer III).
- hint.apkg: deck "Pocket Hint", 1 note of the note type "Pocket Hint" (fields Front, Hint,
  Back; front template `{{Front}}<br>{{hint:Hint}}`): front "Hint card", hint "Hint text",
  back "Hint answer". rslib renders the hint as Anki does: `<a class=hint href="#"
  onclick=...>Hint</a>` and a hidden `<div id="hint..." class=hint>Hint text</div>`.

In small and big the first note's front is `ما هو القلب؟<br><img src="قلب.jpg">`.
Images are real, decodable JPEG and PNG files of random noise (noise barely
compresses, so the package really is big). Every image is used by a note, so an
import copies all of them. Notes have fixed guids, so a re-import matches them.

Runs in WSL with Anki's Python package in a venv:
    python3 -m venv /root/venv-anki
    /root/venv-anki/bin/pip install anki==26.11 pillow numpy
    /root/venv-anki/bin/python scripts/make-test-decks.py [OUT_DIR] [--only small|big|nested|progress|features|links|sound|hint]
Same seed, same images: re-running gives the same media bytes.
"""

from __future__ import annotations

import argparse
import io
import os
import shutil
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

from anki.collection import Collection, DeckIdLimit, ExportAnkiPackageOptions

HEART_FRONT = "ما هو القلب؟"
HEART_IMAGE = "قلب.jpg"
HEART_BACK = "القلب عضلة تضخ الدم إلى الجسم كله."

DECKS = {
    # name: (deck name, notes, images, mean image bytes)
    "small": ("Pocket Small", 20, 5, 40_000),
    "big": ("Pocket Big", 20_000, 3_000, 400_000),
}

NESTED = "Pocket Nested"
NESTED_DECKS = {
    # deck name under NESTED: notes
    "Child": 3,
    "Child::Grandchild": 2,
    "Later": 2,
}
NESTED_STUDIED = "Later"  # its cards are answered Easy: due in days

PROGRESS = "Pocket Progress"
PROGRESS_NOTES = 8
PROGRESS_STUDIED = 5  # answered Easy
PROGRESS_DUE_TODAY = 3  # of the studied ones
PROGRESS_NEW_PER_DAY = 2

LINKS = "Pocket Links"
LINKS_NOTES = [
    ('Source: <a href="https://example.com/source">example.com</a>', "Link answer"),
    ('Refresh card<meta http-equiv="refresh" content="0;url=https://example.com/refresh">', "Refresh answer"),
    ('Encoded refresh card<meta http-equiv="&#114;efresh" content="0;url=https://example.com/encoded">', "Encoded answer"),
    ('Base card<base href="https://example.com/base/"><a href="#x">Jump</a><p id="x">Target</p>', "Base answer"),
    ("Bare anchor card <a>Plain</a>", "Bare answer"),
    (
        'Use card<svg width="200" height="100"><defs><a id="l" href="https://example.com/use">'
        '<rect width="200" height="100" fill="teal"/></a></defs><use href="#l"/></svg>',
        "Use answer",
    ),
    ('Checkbox card <input type="checkbox" id="tick"><label for="tick">Tick</label>', "Checkbox answer"),
    (
        'Nested use card<details open><summary><svg width="200" height="100"><defs>'
        '<a id="nl" href="https://example.com/nested"><rect width="200" height="100" fill="teal"/></a>'
        '<use id="nu" href="#nl"/></defs><use href="#nu"/></svg></summary></details>',
        "Nested use answer",
    ),
    (
        'Group use card<button><svg width="200" height="100"><defs>'
        '<a id="gl" href="https://example.com/group"><rect width="200" height="100" fill="teal"/></a>'
        '<g id="gg"><use href="#gl"/></g></defs><use href="#gg"/></svg></button>',
        "Group use answer",
    ),
    (
        'Label use card<label><svg width="200" height="100"><defs>'
        '<a id="ll" href="https://example.com/label"><rect width="200" height="100" fill="teal"/></a>'
        '<use id="lu" href="#ll"/></defs><use href="#lu"/></svg></label>',
        "Label use answer",
    ),
]

FEATURES = "Pocket Features"
FEATURES_IMAGE = "café & crème.png"
FEATURES_NOTES = [
    # (front, back), studied in this order
    ("ما هي الرئة؟", "الرئة تنقل الأكسجين إلى الدم."),
    (r"What is \(x^2\) when x = 3?", r"\(x^2 = 9\)<br>\[\sqrt{81} = 9\]"),
    ('Missing picture<br><img src="missing.png">', "Nothing is shown above"),
    ('Café picture<br><img src="café &amp; crème.png">', "A picture with a non-ASCII name"),
]

SOUND = "Pocket Sound"
SOUND_FILES = {
    # file name: MP3 frames (1152 samples each at 44.1 kHz: about 26 ms)
    "beep.mp3": 20,
    "chime.mp3": 30,
}
SOUND_NOTES = [
    ("Sound card[sound:beep.mp3]", "Sound answer[sound:chime.mp3]"),
    ("[sound:beep.mp3]", "Sound only answer"),
    ("TTS card [anki:tts lang=en_US]Hello[/anki:tts]", "TTS answer"),
    ("Missing sound card[sound:missing.mp3]", "Missing sound answer"),
]

HINT = "Pocket Hint"
HINT_NOTE = {"Front": "Hint card", "Hint": "Hint text", "Back": "Hint answer"}

# Bytes per pixel of a noise JPEG at quality 92 (measured once at start-up).
JPEG_QUALITY = 92


def measure_jpeg_bpp(rng: np.random.Generator) -> float:
    side = 256
    data = encode(noise(rng, side, side), "jpg")
    return len(data) / (side * side)


def noise(rng: np.random.Generator, width: int, height: int) -> Image.Image:
    return Image.fromarray(rng.integers(0, 256, (height, width, 3), dtype=np.uint8), "RGB")


def encode(img: Image.Image, kind: str) -> bytes:
    buf = io.BytesIO()
    if kind == "jpg":
        img.save(buf, "JPEG", quality=JPEG_QUALITY)
    else:
        img.save(buf, "PNG", compress_level=1)
    return buf.getvalue()


def image_bytes(rng: np.random.Generator, target: int, kind: str, jpeg_bpp: float) -> bytes:
    """A noise image of about `target` bytes, 4:3, at least 64 px wide."""
    bpp = jpeg_bpp if kind == "jpg" else 3.0
    pixels = max(target / bpp, 64 * 48)
    width = max(64, int((pixels * 4 / 3) ** 0.5))
    height = max(48, int(pixels / width))
    return encode(noise(rng, width, height), kind)


def media_name(index: int) -> str:
    if index == 0:
        return HEART_IMAGE
    return f"img{index:05d}.{'png' if index % 4 == 0 else 'jpg'}"


def build(kind: str, out_dir: Path, rng: np.random.Generator, jpeg_bpp: float) -> Path:
    deck_name, note_count, image_count, mean_bytes = DECKS[kind]
    work = Path(tempfile.mkdtemp(prefix=f"ap-deck-{kind}-"))
    try:
        col = Collection(str(work / "collection.anki2"))
        media_dir = Path(col.media.dir())
        deck_id = col.decks.id(deck_name)
        basic = col.models.by_name("Basic")

        total_media = 0
        for i in range(image_count):
            name = media_name(i)
            target = int(rng.uniform(0.35, 1.65) * mean_bytes)
            data = image_bytes(rng, target, "jpg" if name.endswith(".jpg") else "png", jpeg_bpp)
            (media_dir / name).write_bytes(data)
            total_media += len(data)
            if i % 250 == 0:
                print(f"{kind}: image {i}/{image_count}, {total_media / 1e6:.0f} MB", flush=True)

        for i in range(note_count):
            note = col.new_note(basic)
            note.guid = f"ap-{kind}-{i:05d}"
            if i == 0:
                note["Front"] = f'{HEART_FRONT}<br><img src="{HEART_IMAGE}">'
                note["Back"] = HEART_BACK
            else:
                note["Front"] = f"{deck_name} question {i}"
                note["Back"] = f"answer {i}"
                if i < image_count:
                    note["Back"] += f'<br><img src="{media_name(i)}">'
            col.add_note(note, deck_id)
        print(f"{kind}: {note_count} notes, {image_count} images, {total_media} bytes of media", flush=True)

        out_dir.mkdir(parents=True, exist_ok=True)
        out = out_dir / f"{kind}.apkg"
        col.export_anki_package(
            out_path=str(out),
            options=ExportAnkiPackageOptions(
                with_scheduling=False, with_deck_configs=False, with_media=True, legacy=False
            ),
            limit=DeckIdLimit(deck_id),
        )
        col.close()
        print(f"{kind}: wrote {out} ({out.stat().st_size} bytes)", flush=True)
        return out
    finally:
        shutil.rmtree(work, ignore_errors=True)


def study_all_easy(col: Collection, deck_id: int, limit: int | None = None) -> list[int]:
    """Answers the deck's queued cards Easy (up to `limit`); returns their ids.

    Then clears every deck's "studied today" counts, which an export with scheduling
    carries along: they would use up today's new cards where the package is imported.
    It also expands every deck: decks made here come out collapsed, and an export with
    scheduling carries that along too.
    """
    from anki.scheduler.v3 import CardAnswer

    col.decks.select(deck_id)
    studied: list[int] = []
    while limit is None or len(studied) < limit:
        cards = col.sched.get_queued_cards(fetch_limit=1).cards
        if not cards:
            break
        card = col.get_card(cards[0].card.id)
        card.start_timer()
        col.sched.answer_card(col.sched.build_answer(card=card, states=cards[0].states, rating=CardAnswer.EASY))
        studied.append(card.id)
    for deck in col.decks.all():
        for key in ("newToday", "revToday", "lrnToday", "timeToday"):
            deck[key] = [0, 0]
        deck["collapsed"] = False
        deck["browserCollapsed"] = False
        col.decks.save(deck)
    return studied


def build_nested(out_dir: Path) -> Path:
    """nested.apkg: a parent deck with subdecks (and a sub-subdeck), one with nothing due."""
    work = Path(tempfile.mkdtemp(prefix="ap-deck-nested-"))
    try:
        col = Collection(str(work / "collection.anki2"))
        parent_id = col.decks.id(NESTED)
        basic = col.models.by_name("Basic")
        for sub, note_count in NESTED_DECKS.items():
            deck_id = col.decks.id(f"{NESTED}::{sub}")
            for i in range(note_count):
                note = col.new_note(basic)
                note.guid = f"ap-nested-{sub.replace('::', '-').lower()}-{i:02d}"
                note["Front"] = f"{sub} question {i + 1}"
                note["Back"] = f"{sub} answer {i + 1}"
                col.add_note(note, deck_id)

        study_all_easy(col, col.decks.id(f"{NESTED}::{NESTED_STUDIED}"))

        out_dir.mkdir(parents=True, exist_ok=True)
        out = out_dir / "nested.apkg"
        col.export_anki_package(
            out_path=str(out),
            options=ExportAnkiPackageOptions(
                with_scheduling=True, with_deck_configs=False, with_media=False, legacy=False
            ),
            limit=DeckIdLimit(parent_id),
        )
        col.close()
        print(f"nested: wrote {out} ({out.stat().st_size} bytes)", flush=True)
        return out
    finally:
        shutil.rmtree(work, ignore_errors=True)


def build_progress(out_dir: Path) -> Path:
    """progress.apkg: a deck with review history, due reviews and its own options."""
    work = Path(tempfile.mkdtemp(prefix="ap-deck-progress-"))
    try:
        col = Collection(str(work / "collection.anki2"))
        deck_id = col.decks.id(PROGRESS)
        basic = col.models.by_name("Basic")
        for i in range(PROGRESS_NOTES):
            note = col.new_note(basic)
            note.guid = f"ap-progress-{i:02d}"
            note["Front"] = f"Progress question {i + 1}"
            note["Back"] = f"Progress answer {i + 1}"
            col.add_note(note, deck_id)

        # Study the first cards (Easy: real reviews in the review log, due in days);
        # some of them are due again today.
        studied = study_all_easy(col, deck_id, PROGRESS_STUDIED)
        col.sched.set_due_date(studied[:PROGRESS_DUE_TODAY], "0")

        # The deck's own options.
        config_id = col.decks.add_config_returning_id(PROGRESS)
        config = col.decks.get_config(config_id)
        config["new"]["perDay"] = PROGRESS_NEW_PER_DAY
        col.decks.update_config(config)
        deck = col.decks.get(deck_id)
        col.decks.set_config_id_for_deck_dict(deck, config_id)
        col.decks.save(deck)

        out_dir.mkdir(parents=True, exist_ok=True)
        out = out_dir / "progress.apkg"
        col.export_anki_package(
            out_path=str(out),
            options=ExportAnkiPackageOptions(
                with_scheduling=True, with_deck_configs=True, with_media=False, legacy=False
            ),
            limit=DeckIdLimit(deck_id),
        )
        col.close()
        print(f"progress: wrote {out} ({out.stat().st_size} bytes)", flush=True)
        return out
    finally:
        shutil.rmtree(work, ignore_errors=True)


def build_basic(out_dir: Path, kind: str, deck_name: str, notes: list[tuple[str, str]]) -> Path:
    """<kind>.apkg: deck `deck_name` with Basic notes (front, back), no media, no scheduling."""
    work = Path(tempfile.mkdtemp(prefix=f"ap-deck-{kind}-"))
    try:
        col = Collection(str(work / "collection.anki2"))
        deck_id = col.decks.id(deck_name)
        basic = col.models.by_name("Basic")
        for i, (front, back) in enumerate(notes):
            note = col.new_note(basic)
            note.guid = f"ap-{kind}-{i:02d}"
            note["Front"] = front
            note["Back"] = back
            col.add_note(note, deck_id)

        out_dir.mkdir(parents=True, exist_ok=True)
        out = out_dir / f"{kind}.apkg"
        col.export_anki_package(
            out_path=str(out),
            options=ExportAnkiPackageOptions(
                with_scheduling=False, with_deck_configs=False, with_media=False, legacy=False
            ),
            limit=DeckIdLimit(deck_id),
        )
        col.close()
        print(f"{kind}: wrote {out} ({out.stat().st_size} bytes)", flush=True)
        return out
    finally:
        shutil.rmtree(work, ignore_errors=True)


def build_features(out_dir: Path, rng: np.random.Generator, jpeg_bpp: float) -> Path:
    """features.apkg: Arabic, MathJax, a missing picture and a non-ASCII picture name."""
    work = Path(tempfile.mkdtemp(prefix="ap-deck-features-"))
    try:
        col = Collection(str(work / "collection.anki2"))
        deck_id = col.decks.id(FEATURES)
        basic = col.models.by_name("Basic")
        (Path(col.media.dir()) / FEATURES_IMAGE).write_bytes(image_bytes(rng, 20_000, "png", jpeg_bpp))
        for i, (front, back) in enumerate(FEATURES_NOTES):
            note = col.new_note(basic)
            note.guid = f"ap-features-{i:02d}"
            note["Front"] = front
            note["Back"] = back
            col.add_note(note, deck_id)

        out_dir.mkdir(parents=True, exist_ok=True)
        out = out_dir / "features.apkg"
        col.export_anki_package(
            out_path=str(out),
            options=ExportAnkiPackageOptions(
                with_scheduling=False, with_deck_configs=False, with_media=True, legacy=False
            ),
            limit=DeckIdLimit(deck_id),
        )
        col.close()
        print(f"features: wrote {out} ({out.stat().st_size} bytes)", flush=True)
        return out
    finally:
        shutil.rmtree(work, ignore_errors=True)


def silent_mp3(frames: int) -> bytes:
    """A valid MP3 of `frames` silent frames: MPEG-1 Layer III, 128 kb/s, 44.1 kHz, mono.

    Each frame is its 4-byte header and zeros: zero side information (no main data,
    no scale factors) decodes to silence. 144 * 128000 / 44100 = 417 bytes a frame.
    """
    header = bytes([0xFF, 0xFB, 0x90, 0xC4])
    frame = header + bytes(417 - len(header))
    return frame * frames


def build_sound(out_dir: Path) -> Path:
    """sound.apkg: sounds on the question and the answer, a sound only, TTS, a missing sound."""
    work = Path(tempfile.mkdtemp(prefix="ap-deck-sound-"))
    try:
        col = Collection(str(work / "collection.anki2"))
        deck_id = col.decks.id(SOUND)
        basic = col.models.by_name("Basic")
        for name, frames in SOUND_FILES.items():
            (Path(col.media.dir()) / name).write_bytes(silent_mp3(frames))
        for i, (front, back) in enumerate(SOUND_NOTES):
            note = col.new_note(basic)
            note.guid = f"ap-sound-{i:02d}"
            note["Front"] = front
            note["Back"] = back
            col.add_note(note, deck_id)

        out_dir.mkdir(parents=True, exist_ok=True)
        out = out_dir / "sound.apkg"
        col.export_anki_package(
            out_path=str(out),
            options=ExportAnkiPackageOptions(
                with_scheduling=False, with_deck_configs=False, with_media=True, legacy=False
            ),
            limit=DeckIdLimit(deck_id),
        )
        col.close()
        print(f"sound: wrote {out} ({out.stat().st_size} bytes)", flush=True)
        return out
    finally:
        shutil.rmtree(work, ignore_errors=True)


def build_hint(out_dir: Path) -> Path:
    """hint.apkg: a card with a hint field ({{hint:Hint}}), no media, no scheduling."""
    work = Path(tempfile.mkdtemp(prefix="ap-deck-hint-"))
    try:
        col = Collection(str(work / "collection.anki2"))
        deck_id = col.decks.id(HINT)
        models = col.models
        notetype = models.new(HINT)
        for name in HINT_NOTE:
            models.add_field(notetype, models.new_field(name))
        template = models.new_template("Card 1")
        template["qfmt"] = "{{Front}}<br>{{hint:Hint}}"
        template["afmt"] = "{{FrontSide}}<hr id=answer>{{Back}}"
        models.add_template(notetype, template)
        models.add(notetype)
        note = col.new_note(models.by_name(HINT))
        note.guid = "ap-hint-00"
        for name, value in HINT_NOTE.items():
            note[name] = value
        col.add_note(note, deck_id)

        out_dir.mkdir(parents=True, exist_ok=True)
        out = out_dir / "hint.apkg"
        col.export_anki_package(
            out_path=str(out),
            options=ExportAnkiPackageOptions(
                with_scheduling=False, with_deck_configs=False, with_media=False, legacy=False
            ),
            limit=DeckIdLimit(deck_id),
        )
        col.close()
        print(f"hint: wrote {out} ({out.stat().st_size} bytes)", flush=True)
        return out
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    default_out = Path(__file__).resolve().parent.parent / "testdata"
    parser.add_argument("out_dir", nargs="?", type=Path, default=default_out)
    parser.add_argument("--only", choices=sorted([*DECKS, "nested", "progress", "features", "links", "sound", "hint"]))
    args = parser.parse_args()

    jpeg_bpp = measure_jpeg_bpp(np.random.default_rng(0))
    for seed, kind in enumerate(DECKS, start=1):
        # A fixed seed per deck, so --only gives the same bytes as a full run.
        if args.only in (None, kind):
            build(kind, args.out_dir, np.random.default_rng(seed), jpeg_bpp)
    if args.only in (None, "nested"):
        build_nested(args.out_dir)
    if args.only in (None, "progress"):
        build_progress(args.out_dir)
    if args.only in (None, "links"):
        build_basic(args.out_dir, "links", LINKS, LINKS_NOTES)
    if args.only in (None, "features"):
        build_features(args.out_dir, np.random.default_rng(len(DECKS) + 1), jpeg_bpp)
    if args.only in (None, "sound"):
        build_sound(args.out_dir)
    if args.only in (None, "hint"):
        build_hint(args.out_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main())
