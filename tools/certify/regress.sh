#!/usr/bin/env bash
# Run the local Linux x64 regression suite. A missing AMD device fails the run.
set -euo pipefail
cd "$(dirname "$0")/../.."
case "${1:-}" in
  "") matrix=0 ;;
  --matrix) matrix=1 ;;
  *) echo "Usage: bun run verify:native [--matrix]" >&2; exit 2 ;;
esac
if (( $# > 1 )); then echo "Unexpected argument: $2" >&2; exit 2; fi
for tool in bun docker ffmpeg ffprobe strace; do command -v "$tool" >/dev/null; done
docker info >/dev/null
mkdir -p .bench
out=$(mktemp -d .bench/regression.XXXXXX)
echo "Regression evidence in $out"
build=$(git rev-parse --short HEAD)
if [[ -n $(git status --porcelain) ]]; then build="$build-local"; fi
unset TONGUE_PACKED_ROOT TONGUE_RENDERER_CATALOG TONGUE_RENDERER_SHA256
bun run pack:native
bun test scripts/release tools/certify packages/renderer/test
digest=$(bun tools/certify/run.ts pack "$out/bundle")
# Regenerate the lossless reference in a fresh directory. check.ts validates the
# decoded reference against committed hashes before comparing either candidate.
bun tools/certify/run.ts run "$out/bundle" "$digest" "$out/reference" "$build" native
bun tools/certify/reference.ts "$out/bundle" "$digest" "$out/reference" "$out/capture"
kit=$(mktemp -d)
trap 'rm -rf "$kit"' EXIT
cp -a dist/native-linux-x64/installed/. "$kit/"
cp tools/certify/installed.ts "$kit/"
bun tools/certify/output.ts "$kit/node_modules/.bin/tongue"
for backend in amd cpu; do
  if [[ $backend == cpu ]]; then export CPU_ONLY=1; else export CPU_ONLY=0; fi
  echo "Checking $backend"
  bash tools/certify/amd-env.sh "$out/$backend" "tools/certify/$backend.ts" "$out/bundle" "$digest" "$build"
  bun tools/certify/check.ts "$out/bundle" "$out/capture" "$out/reference" "$out/$backend/movies" "$build" "$backend"
  bash tools/certify/amd-env.sh "$out/$backend-recovery" tools/certify/amd-smoke.ts "$out/bundle" "$backend"
  TONGUE_PACKED_ROOT="$kit" bash tools/certify/amd-env.sh "$out/$backend-installed" installed.ts
  if (( matrix )); then
    bash tools/certify/amd-env.sh "$out/$backend-matrix" tools/certify/matrix.ts "$out/bundle" "$digest" "$backend"
  fi
done
if (( matrix )); then
  bun tools/certify/matrix-check.ts "$out/bundle" "$out/capture" "$out/amd-matrix/matrix" "$out/cpu-matrix/matrix" "$out/pairs.json"
fi
echo "Native regressions passed. Results in $out"
