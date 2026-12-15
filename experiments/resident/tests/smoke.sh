#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .lab
run=$(mktemp -d "$PWD/.lab/clock-XXXX")
cp tests/*.mjs "$run/"
cp tests/clock.tsx "$run/film.tsx"
echo '{"type":"module","private":true}' > "$run/package.json"
bun "$run/make-fixture.mjs"
ffmpeg -v error -f s16le -ar 48000 -ac 2 -i "$run/clicks.s16" -c:a copy "$run/clicks.wav"
render=(bun cli/src/bin.ts render "$run/film.tsx" --resident --qp 8 --json)
"${render[@]}" --out "$run/clock-render.mp4"
bun "$run/check.mjs" verify "$run/result" "$run/clock-render.mp4"
if TONGUE_VAAPI_DEVICE=/dev/null "${render[@]}" --out "$run/bad.mp4" >"$run/negative.log" 2>&1; then
  echo "Unexpected fallback" >&2
  exit 1
fi
test ! -s "$run/bad.mp4"
echo "Verified output and device rejection in $run"
