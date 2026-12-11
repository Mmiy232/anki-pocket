#!/usr/bin/env bash
# Source this file inside WSL Ubuntu: source scripts/env.sh
source /root/src/emsdk/emsdk_env.sh >/dev/null 2>&1
source "$HOME/.cargo/env"
export CARGO_TARGET_DIR=/root/build/anki-pocket-target
export ANKI_SRC=/root/src/anki
