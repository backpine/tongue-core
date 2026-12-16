#!/usr/bin/env bash
# Requires a Linux regression capture. Reference replay needs the original x86 audio decoder.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ $# != 1 ]]; then echo "Supply a Linux regression directory with capture/ and reference/" >&2; exit 2; fi
reference=$1
test -f "$reference/reference/run.json"
test -f "$reference/capture/clock.pcm"
unset TONGUE_RENDERER_CATALOG TONGUE_RENDERER_SHA256 TONGUE_PACKED_ROOT
bun run pack:apple
mkdir -p .bench
out=$(mktemp -d "$PWD/.bench/apple.XXXXXX")
kit=$(mktemp -d)
trap 'rm -rf "$kit"' EXIT
cp -a dist/native-darwin-arm64/installed/. "$kit/"
kit=$(cd "$kit" && pwd -P)
export TONGUE_RENDERER_HOME="$kit/.bench/gpu/renderers" TONGUE_MEDIA_CACHE="$kit/cache"
echo "Apple evidence in $out"
cp dist/apple-arm64.tar.gz.sha256 "$out/"
build=$(git rev-parse HEAD 2>/dev/null || cat packages/renderer-apple/target/build.sha256)
cp tools/certify/installed.ts "$kit/"
(cd "$kit" && bun installed.ts) | tee "$out/installed.log"
TONGUE_TEST_APPLE=1 bun tools/certify/output.ts "$kit/node_modules/.bin/tongue"
bun tools/certify/run.ts pack "$out/bundle"
bun tools/certify/amd-smoke.ts "$out/bundle" apple
cp tools/certify/{bundle.ts,run.ts,reference.json} "$kit/"
sed 's|../../packages/renderer/src/apple/provider.ts|@tongue-core/renderer/apple|' tools/certify/apple.ts > "$kit/apple.ts"
(
  cd "$kit"
  export DYLD_PRINT_LIBRARIES=1 DYLD_PRINT_TO_FILE="$out/process.trace"
  TONGUE_FFMPEG=/unavailable TONGUE_FFPROBE=/unavailable bun apple.ts "$out/bundle" "$out/movies" "$build"
)
bash tools/certify/apple-check.sh "$reference" "$out" "$build"
