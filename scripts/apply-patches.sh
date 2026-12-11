#!/usr/bin/env bash
# Reset the Anki checkout to the pinned 26.11 commit, then apply engine/patches/*.patch in order.
# Run inside WSL Ubuntu. Keeps the ftl submodules and ignored build output (out/).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANKI_SRC="${ANKI_SRC:-/root/src/anki}"
ANKI_COMMIT=3bd448040c3dd432134fa2e0284dd9a703b0b726

cd "$ANKI_SRC"
# Discard earlier patching: tracked files back to the pinned commit, and files
# that patches added removed. Without -x, git clean keeps ignored files, and
# without -ff it does not delete the submodule checkouts.
git reset -q --hard "$ANKI_COMMIT"
git clean -fdq

shopt -s nullglob
for patch in "$REPO_ROOT"/engine/patches/*.patch; do
  echo "applying $(basename "$patch")"
  git apply --whitespace=nowarn "$patch"
done
