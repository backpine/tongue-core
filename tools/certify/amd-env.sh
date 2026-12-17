#!/usr/bin/env bash
# Minimal hardware test host. Only the requested node, temporary filesystems and the fresh result folder are writable.
set -euo pipefail
cd "$(dirname "$0")/../.."
dir=$(realpath "${1:?result directory}")
mkdir -p "$dir"
shift
device_args=()
node=${AMD_RENDER_NODE:-}
if [[ ${CPU_ONLY:-0} != 1 ]]; then
  if [[ -z "$node" ]]; then
    for vendor in /sys/class/drm/renderD*/device/vendor; do
      if [[ -r "$vendor" && $(cat "$vendor") == 0x1002 ]]; then
        node="/dev/dri/$(basename "$(dirname "$(dirname "$vendor")")")"
        break
      fi
    done
  fi
  [[ -c "$node" ]] || { echo 'AMD render device unavailable' >&2; exit 1; }
  device_args=(--device "$node" --group-add "$(stat -c %g "$node")")
else
  node=""
fi
mkdir -p .bench/gpu
root=$PWD
pkg=packages/media-linux-x64/target/bin
if [[ -n ${TONGUE_PACKED_ROOT:-} ]]; then
  root=$(realpath "$TONGUE_PACKED_ROOT")
  pkg=$root/node_modules/@tongue-core/media-linux-x64/target/bin
  test -x "$pkg/audio"
  mkdir -p "$root/.bench/gpu"
fi
stage=$(mktemp -d "$PWD/.bench/amd-runtime.XXXXXX")
trap 'find "$stage" -delete' EXIT
mkdir -p "$stage"/{bin,lib/dri,lib/gbm}
for name in bun strace; do cp -L "$(command -v "$name")" "$stage/bin/"; done
lib=/usr/lib/x86_64-linux-gnu
cp -L "$lib/gbm/dri_gbm.so" "$stage/lib/gbm/"
cp -L "$lib"/dri/{radeonsi_dri.so,radeonsi_drv_video.so} "$stage/lib/dri/"
cp -L "$lib"/{libEGL.so.1,libGLESv2.so.2,libGLESv1_CM.so.1,libEGL_mesa.so.0,libGL.so.1,libgbm.so.1,libva-drm.so.2,libva.so.2} "$stage/lib/"
ldd "$stage"/bin/* "$pkg"/{audio,inspect} packages/renderer-{amd,cpu}/target/bin/*.so "$stage"/lib/*.so* "$stage"/lib/dri/*.so |
  awk '$2=="=>" && $3 ~ /^\// {print $3}' | sort -u |
  while read -r file; do cp -L "$file" "$stage/lib/$(basename "$file")"; done
cp -L /lib64/ld-linux-x86-64.so.2 "$stage/lib/"
find "$stage" "$pkg" -type f -printf '%f\n' |sort >"$dir/runtime.txt"
if grep -Ei '^(ffmpeg|ffprobe|ffplay|lib(avcodec|avformat|avutil|avdevice|avfilter|swscale|swresample|postproc)\.)' "$dir/runtime.txt"; then exit 1; fi
docker run --rm "${device_args[@]}" --user "$(id -u):$(id -g)" \
  --network none --read-only --tmpfs /tmp --tmpfs /pressure:rw,size=64k,mode=1777 --cap-drop=ALL --security-opt=no-new-privileges --shm-size 512m \
  -v "$stage/bin:/usr/bin:ro" -v "$stage/lib:/usr/lib/x86_64-linux-gnu:ro" \
  -v /usr/share/libdrm:/usr/share/libdrm:ro -v /usr/share/glvnd:/usr/share/glvnd:ro \
  -v "$root:/workspace:ro" -v "$dir:/workspace/.bench/gpu:rw" --workdir /workspace \
  -e PATH=/usr/bin -e HOME=/tmp -e XDG_CACHE_HOME=/tmp/.cache -e LIBVA_DRIVER_NAME=radeonsi \
  -e TONGUE_RENDERER_HOME=/workspace/.bench/gpu/renderers -e TONGUE_MEDIA_CACHE=/workspace/.bench/gpu/cache -e AMD_RENDER_NODE="$node" \
  --entrypoint /usr/bin/strace node@sha256:c3de60bf2f9dd0ac6370e6117950ff62d6e339527e7472301c9c78a017978392 \
  -f --seccomp-bpf -qq -s 350 -e trace=execve,execveat,openat -o /workspace/.bench/gpu/process.trace /usr/bin/bun "$@"
bun tools/certify/audit.ts "$dir/process.trace"
