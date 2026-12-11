#!/usr/bin/env bash
# Build Anki's rslib for wasm32-unknown-emscripten and copy the result to web/public/engine/.
# Run inside WSL Ubuntu: bash scripts/build-engine.sh
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_ROOT/scripts/env.sh"

bash "$REPO_ROOT/scripts/apply-patches.sh"

# protoc comes from apt.
if [ -z "${PROTOC:-}" ]; then
  PROTOC="$(command -v protoc || true)"
fi
[ -n "$PROTOC" ] || { echo "protoc not found (apt install protobuf-compiler, or set PROTOC)" >&2; exit 1; }
export PROTOC
# One descriptor-set path for both builds of anki_proto (host build-dependency and
# wasm). Without it rslib's build script looks under the wasm target dir, which the
# wasm anki_proto build may not have written yet.
export DESCRIPTORS_BIN="$CARGO_TARGET_DIR/anki_descriptors.bin"

cd "$REPO_ROOT/engine"
# The nightly is pinned by engine/rust-toolchain.toml (do not use +nightly here).
cargo build --release "$@"

OUT="$CARGO_TARGET_DIR/wasm32-unknown-emscripten/release"
DEST="$REPO_ROOT/web/public/engine"
mkdir -p "$DEST"
cp "$OUT/anki_wasm.wasm" "$DEST/"
# emcc wrote the glue as anki_wasm.js (rustc's crate name) before cargo renamed it, so
# the glue starts its pthread workers from "anki_wasm.js". Point them at the real name.
sed 's/"anki_wasm\.js"/"anki-wasm.js"/g' "$OUT/anki-wasm.js" > "$DEST/anki-wasm.js"
grep -q '"anki-wasm.js"' "$DEST/anki-wasm.js" || { echo "pthread worker URL not found in glue" >&2; exit 1; }
ls -la "$DEST"
# GitHub Pages CI cannot build the engine: keep a committed copy that the Pages build
# stages into dist/engine (web/scripts/stage-engine.mjs). Commit it after a rebuild.
mkdir -p "$REPO_ROOT/web/engine-dist"
cp "$DEST/anki-wasm.js" "$DEST/anki_wasm.wasm" "$REPO_ROOT/web/engine-dist/"
