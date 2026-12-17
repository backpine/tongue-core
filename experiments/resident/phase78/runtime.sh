#!/usr/bin/env bash
# Minimal network-isolated runtime. Only explicitly selected executables and their dependency closure are copied.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$(realpath ../..)
base=$PWD/.lab/p78
envroot=$base/runtime
mkdir -p "$envroot"/{bin,lib/dri,tools} "$base"/{jobs,raw}
mkdir -p phase78/results out/p78
while read -r hash || [[ -n "$hash" ]]; do
 [[ "$hash" =~ ^[0-9a-f]{64}$ ]] || exit 1
 cp "${ORIGINALS:-.lab/p45/media/originals}/$hash" "$base/raw/$hash"
done <phase45/sources.txt
test -s films/loop/input.mp4
for name in bash sleep env strace ls cat grep find;do cp -L "$(command -v "$name")" "$envroot/bin/";done
ln -sf bash "$envroot/bin/sh"
cp -L "$(command -v bun)" "$envroot/bin/bun"
cp -L .deps/{audio,vld.so,libtongue_input.so,inspect,prepare} "$envroot/tools/"
lib=/usr/lib/x86_64-linux-gnu
mkdir -p "$envroot/lib/gbm"; cp -L "$lib/gbm/dri_gbm.so" "$envroot/lib/gbm/"
cp -L "$lib"/dri/{radeonsi_dri.so,radeonsi_drv_video.so} "$envroot/lib/dri/"
cp -L "$lib"/{libEGL.so.1,libGLESv2.so.2,libGLESv1_CM.so.1,libEGL_mesa.so.0,libGL.so.1,libgbm.so.1,libva-drm.so.2,libva.so.2} "$envroot/lib/"
ldd "$envroot"/bin/* .deps/{audio,vld.so,libtongue_input.so,inspect,prepare} gpu-raster/target/release/libgpu_raster.so "$envroot"/lib/*.so* "$envroot"/lib/dri/*.so | awk '$2=="=>" && $3 ~ /^\// {print $3}'|sort -u|while read -r x;do
 cp -L "$x" "$envroot/lib/$(basename "$x")"
done
cp -L /lib64/ld-linux-x86-64.so.2 "$envroot/lib/"
if find "$envroot" | grep -E '/(ffmpeg|ffprobe|ffplay|lib(avcodec|avutil|avfilter|avdevice|avformat|swscale|postproc|swresample)\.)';then exit 1;fi
find "$envroot" -type f -printf '%f\n' |sort >phase78/results/runtime.txt
docker run --rm -d --device /dev/dri/renderD128 --group-add "$(stat -c %g /dev/dri/renderD128)" --user "$(id -u):$(id -g)" --cap-drop=ALL --security-opt=no-new-privileges --network none --shm-size 512m \
 -v "$envroot/bin:/usr/bin:ro" -v "$envroot/lib:/usr/lib/x86_64-linux-gnu:ro" -v /usr/share/libdrm:/usr/share/libdrm:ro -v /usr/share/glvnd:/usr/share/glvnd:ro \
 -v "$root:$root:ro" -v "$envroot/tools:$PWD/.deps:ro" -v "$base/jobs:$PWD/.lab:rw" -v "$base/raw:/raw:ro" -v "$PWD/out/p78:$PWD/out/p78:rw" -v "$PWD/phase78/results:$PWD/phase78/results:rw" --workdir "$PWD" \
 -e PATH=/usr/bin -e HOME=/tmp -e XDG_CACHE_HOME=/tmp/.cache -e LIBVA_DRIVER_NAME=radeonsi -e LD_LIBRARY_PATH=/usr/lib/x86_64-linux-gnu \
 -e TONGUE_DIRECT_VA=1 -e TONGUE_NATIVE_INPUT=1 -e TONGUE_NATIVE_AV=1 -e TONGUE_DIRECT_DECODE=1 -e TONGUE_NATIVE_PREP=1 \
 -e TONGUE_FFMPEG=/unavailable/ffmpeg -e TONGUE_FFPROBE=/unavailable/ffprobe --entrypoint /usr/bin/sleep node:22-slim 10800 > "$base/cid"
