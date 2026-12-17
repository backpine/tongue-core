#!/usr/bin/env bash
# The verifier and build tools stay on the host. Only the media helpers, their dynamic
# dependencies, Bun, the test fixtures and the tracer enter the offline runtime.
set -euo pipefail
cd "$(dirname "$0")/../.."
renderer=packages/renderer
pkg=packages/media-linux-x64
bash "$renderer/build.sh"
stage=$(mktemp -d "$PWD/$renderer/target/qualification.XXXXXX")
mkdir -p "$stage"/{bin,lib,evidence}
for name in bun strace; do cp -L "$(command -v "$name")" "$stage/bin/"; done
ldd "$stage"/bin/* "$pkg"/target/bin/{audio,inspect} | awk '$2=="=>" && $3 ~ /^\// {print $3}' |
  sort -u | while read -r file; do cp -L "$file" "$stage/lib/$(basename "$file")"; done
cp -L /lib64/ld-linux-x86-64.so.2 "$stage/lib/"
if find "$stage" "$pkg/target/bin" node_modules/.bun -type f |
    grep -Ei '/(ffmpeg|ffprobe|ffplay|lib(avcodec|avutil|avfilter|avformat|avdevice|swresample|swscale|postproc)\.)'; then exit 1; fi
mounts=()
for dir in node_modules/.bun "$renderer"/{src,test,node_modules,package.json} "$pkg"/{test,target/bin,package.json} tools/certify/assets packages/sdk/test/fixtures/tiny/media/tone.m4a; do
  mounts+=(-v "$PWD/$dir:/workspace/$dir:ro")
done
docker run --rm --user "$(id -u):$(id -g)" --read-only --tmpfs /tmp --network none \
  --cap-drop=ALL --security-opt=no-new-privileges --memory 768m --pids-limit 128 \
  -v "$stage/bin:/usr/bin:ro" -v "$stage/lib:/usr/lib/x86_64-linux-gnu:ro" \
  -v "$stage/evidence:/evidence:rw" "${mounts[@]}" --workdir /workspace/packages/media-linux-x64 \
  -e PATH=/usr/bin -e HOME=/tmp -e TONGUE_QUALIFY=1 -e TONGUE_EVIDENCE=/evidence \
  -e TONGUE_FFMPEG=/unavailable/ffmpeg -e TONGUE_FFPROBE=/unavailable/ffprobe \
  --entrypoint /usr/bin/strace node@sha256:c3de60bf2f9dd0ac6370e6117950ff62d6e339527e7472301c9c78a017978392 -f -qq -s 400 -e trace=execve,execveat,openat \
  -o /evidence/process.trace /usr/bin/bun test test/media.test.ts
test -s "$stage/evidence/h264.mp4"
test -s "$stage/evidence/hevc.mp4"
bun tools/certify/audit.ts "$stage/evidence/process.trace"
echo "Evidence in $stage/evidence"
