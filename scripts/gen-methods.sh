#!/usr/bin/env bash
# Regenerate web/src/engine/methods.json from the Anki checkout's descriptor set.
# Run inside WSL Ubuntu, after scripts/build-engine.sh has produced the descriptors:
#   bash scripts/gen-methods.sh
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_ROOT/scripts/env.sh"

export DESCRIPTORS_BIN="${DESCRIPTORS_BIN:-$CARGO_TARGET_DIR/anki_descriptors.bin}"
[ -f "$DESCRIPTORS_BIN" ] || { echo "$DESCRIPTORS_BIN missing: run scripts/build-engine.sh first" >&2; exit 1; }

cd "$REPO_ROOT/engine/gen-methods"
# Host tool, but it sits under engine/, so cargo also reads engine/.cargo/config.toml
# (wasm target, build-std). Override those; the toolchain comes from engine/rust-toolchain.toml.
cargo run --quiet --release \
  --target x86_64-unknown-linux-gnu --config 'unstable.build-std=[]' \
  --target-dir "$CARGO_TARGET_DIR/gen-methods" -- \
  "$REPO_ROOT/web/src/engine/methods.json"
