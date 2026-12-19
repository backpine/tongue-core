#!/usr/bin/env bash
# Installed NVIDIA regression run. Keep verification and fixture creation
# outside the trace so the native runtime must stand on its own.
set -euo pipefail
cd "$(dirname "$0")/../.."
for tool in bun strace ffmpeg ffprobe; do command -v "$tool" >/dev/null; done
unset TONGUE_PACKED_ROOT TONGUE_RENDERER_CATALOG TONGUE_RENDERER_SHA256 TONGUE_TEST_APPLE
mkdir -p .bench
out=$(mktemp -d "$PWD/.bench/nvidia.XXXXXX")
echo "Regression results in $out"
build=$(git rev-parse --short HEAD)
if [[ -n $(git status --porcelain) ]]; then build="$build-local"; fi
bun run pack:native
kit=$(mktemp -d)
trap 'rm -rf "$kit"' EXIT
cp -a dist/native-linux-x64/installed/. "$kit/"
cp tools/certify/installed.ts "$kit/"
export TONGUE_TEST_NVIDIA=1
(
  cd "$kit"
  mkdir -p .bench/gpu
  export TONGUE_RENDERER_HOME=$PWD/.bench/gpu/renderers TONGUE_MEDIA_CACHE=$PWD/.bench/gpu/cache
  export TONGUE_FFMPEG=/unavailable/ffmpeg TONGUE_FFPROBE=/unavailable/ffprobe
  strace -f --seccomp-bpf -qq -s 350 -e trace=execve,execveat,openat -o "$out/process.trace" bun installed.ts
  cp .bench/gpu/{h264,hevc}.{json,mp4} "$out/"
)
bun tools/certify/audit.ts "$out/process.trace"
for lib in libtongue_nvidia.so libgpu_raster.so libcuda.so.1 libnvcuvid.so.1 libnvidia-encode.so.1; do
  grep -F "/$lib\"" "$out/process.trace" | grep ' = [0-9]' >/dev/null || { echo "Missing $lib" >&2; exit 1; }
done
grep -E '"/dev/nvidia[0-9]+", O_RDWR.* = [0-9]+' "$out/process.trace" >/dev/null
export TONGUE_RENDERER_HOME=$kit/renderers TONGUE_MEDIA_CACHE=$kit/cache
cli="$kit/node_modules/.bin/tongue"
bun tools/certify/output.ts "$cli"
digest=$(bun tools/certify/run.ts pack "$out/bundle")
bun tools/certify/run.ts run "$out/bundle" "$digest" "$out/reference" "$build" native
bun tools/certify/reference.ts "$out/bundle" "$digest" "$out/reference" "$out/capture"
bun tools/certify/nvidia.ts "$out/bundle" "$out/capture" "$kit/films" "$cli"
mv "$kit/films" "$out/films"
bun tools/certify/amd-smoke.ts "$out/bundle" nvidia "$out/films/black/stripe.webm"
