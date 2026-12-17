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
grep -q 'Resident initialization' "$run/negative.log"
for option in "--qp 0" "--qp 52" "--encoder x264" "--workers 5" "--raster native"; do
  read -r flag value <<< "$option"
  if bun cli/src/bin.ts render "$run/film.tsx" --resident --json "$flag" "$value" --out "$run/bad.mp4" >"$run/invalid.log" 2>&1; then
    echo "Unexpected success with $option" >&2
    exit 1
  fi
  grep -q 'InvalidRequest' "$run/invalid.log"
  test ! -s "$run/bad.mp4"
done
echo "Verified output and device rejection in $run"
