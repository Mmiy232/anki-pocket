#!/usr/bin/env python3
"""Make the test decks for the import tests (Task 5) and later tasks.

Writes into OUT_DIR (default: <repo>/testdata, which is git-ignored):
- small.apkg: deck "Pocket Small", 20 Basic notes, 5 images (one is قلب.jpg)
- big.apkg:   deck "Pocket Big", 20 000 Basic notes, 3 000 images, about 1.2 GB
- nested.apkg: subdecks, no media (for the deck list tests):
    Pocket Nested                     (no cards of its own)
    Pocket Nested::Child              3 Basic notes
    Pocket Nested::Child::Grandchild  2 Basic notes
    Pocket Nested::Later              2 Basic notes
  (An import with Anki's default options makes every card new, so a deck with nothing
  due is made by the tests, by studying it.)

In small and big the first note's front is `ما هو القلب؟<br><img src="قلب.jpg">`.
Images are real, decodable JPEG and PNG files of random noise (noise barely
compresses, so the package really is big). Every image is used by a note, so an
import copies all of them. Notes have fixed guids, so a re-import matches them.

Runs in WSL with Anki's Python package in a venv:
    python3 -m venv /root/venv-anki
    /root/venv-anki/bin/pip install anki==26.11 pillow numpy
    /root/venv-anki/bin/python scripts/make-test-decks.py [OUT_DIR] [--only small|big|nested]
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


def build_nested(out_dir: Path) -> Path:
    """nested.apkg: a parent deck with subdecks (and a sub-subdeck)."""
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

        out_dir.mkdir(parents=True, exist_ok=True)
        out = out_dir / "nested.apkg"
        col.export_anki_package(
            out_path=str(out),
            options=ExportAnkiPackageOptions(
                with_scheduling=False, with_deck_configs=False, with_media=False, legacy=False
            ),
            limit=DeckIdLimit(parent_id),
        )
        col.close()
        print(f"nested: wrote {out} ({out.stat().st_size} bytes)", flush=True)
        return out
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    default_out = Path(__file__).resolve().parent.parent / "testdata"
    parser.add_argument("out_dir", nargs="?", type=Path, default=default_out)
    parser.add_argument("--only", choices=sorted([*DECKS, "nested"]))
    args = parser.parse_args()

    jpeg_bpp = measure_jpeg_bpp(np.random.default_rng(0))
    for seed, kind in enumerate(DECKS, start=1):
        # A fixed seed per deck, so --only gives the same bytes as a full run.
        if args.only in (None, kind):
            build(kind, args.out_dir, np.random.default_rng(seed), jpeg_bpp)
    if args.only in (None, "nested"):
        build_nested(args.out_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main())
