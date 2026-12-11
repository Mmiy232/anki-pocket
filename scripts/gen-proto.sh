#!/usr/bin/env bash
# Generate the TypeScript protobuf classes in web/src/engine/proto/ from Anki's .proto
# files, with @bufbuild/protoc-gen-es (the generator Anki's own ts/ build uses; v1).
# Run inside WSL Ubuntu: bash scripts/gen-proto.sh
# protoc runs in WSL; node and the plugin are the Windows ones in web/node_modules,
# reached through a small wrapper (WSL can start Windows programs).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANKI_SRC="${ANKI_SRC:-/root/src/anki}"
PLUGIN_JS="$REPO_ROOT/web/node_modules/@bufbuild/protoc-gen-es/bin/protoc-gen-es"
OUT="$REPO_ROOT/web/src/engine/proto"

command -v protoc >/dev/null || { echo "protoc not found" >&2; exit 1; }
[ -f "$PLUGIN_JS" ] || { echo "run npm install in web/ first" >&2; exit 1; }

WRAPPER="$(mktemp)"
trap 'rm -f "$WRAPPER"' EXIT
printf '#!/bin/sh\nexec node.exe "%s"\n' "$(wslpath -w "$PLUGIN_JS")" > "$WRAPPER"
chmod +x "$WRAPPER"

rm -rf "$OUT"
mkdir -p "$OUT"
# target=ts: emit .ts sources (Anki generates js+dts and minifies them with esbuild).
protoc -I "$ANKI_SRC/proto" \
  --plugin="protoc-gen-es=$WRAPPER" \
  --es_out="$OUT" --es_opt=target=ts \
  "$ANKI_SRC"/proto/anki/*.proto
echo "wrote $(find "$OUT" -name '*_pb.ts' | wc -l) files to $OUT"
