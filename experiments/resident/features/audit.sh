#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .lab
dir=$(mktemp -d "$PWD/.lab/features-audit-XXXX")
"${CC:-cc}" -std=c17 -fPIC -shared -Werror -Wall -I.deps/usr/include tests/no-readback.c -o "$dir/guard.so"
if LD_PRELOAD="$dir/guard.so" bun cli/src/bin.ts render films/orbit/film.tsx --raster gpu --workers 1 --encoder x264 --out "$dir/staged.mp4" >"$dir/control.log" 2>&1; then
  echo "The staged renderer escaped the transfer guard" >&2
  exit 1
fi
grep 'Forbidden frame transfer: gl' "$dir/control.log"
bun features/run.mjs "$dir" audit
bun tests/trace.mjs "$dir" features
echo "$dir"
