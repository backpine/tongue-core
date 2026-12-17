#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .lab
dir=$(mktemp -d "$PWD/.lab/audit-XXXX")
cc -std=c17 -fPIC -shared -Werror -Wall -I.deps/usr/include tests/no-readback.c -o "$dir/guard.so"
# Use the staged GPU worker as a positive control. Its mapped pack buffer must trip the guard.
run=(bun cli/src/bin.ts render)
if LD_PRELOAD="$dir/guard.so" "${run[@]}" films/orbit/film.tsx --raster gpu --workers 1 --encoder x264 --out "$dir/staged.mp4" >"$dir/control.log" 2>&1; then
  echo 'Guard missed the staged renderer' >&2
  exit 1
fi
grep 'Forbidden frame transfer: gl' "$dir/control.log"
for name in orbit signal camera mosaic; do
  LD_PRELOAD="$dir/guard.so" LIBVA_TRACE="$dir/$name.trace" "${run[@]}" "films/$name/film.tsx" --resident --qp 8 --json --out "$dir/$name.mp4" > "$dir/$name.json"
  sha256sum "$dir/$name.mp4"
done
bun tests/trace.mjs "$dir"
echo "$dir"
