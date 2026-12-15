#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
build=$(mktemp .deps/vld-XXXXXX)
trap 'rm -f "$build"' EXIT
cc -std=c17 -O3 -Wall -Wextra -Werror -fPIC -shared -Wl,-z,defs -DTONGUE_VLD -DGST_USE_UNSTABLE_API \
 -I.deps -Inative -isystem .deps/usr/include native/{direct,convert,device}.c phase6/native/*.c \
 -o "$build" $(pkg-config --cflags --libs gstreamer-codecparsers-1.0 epoxy libdrm) -l:libva.so.2 -l:libva-drm.so.2 \
 -L.deps -ltongue_input -Wl,-rpath,'$ORIGIN'
if ldd "$build" | grep -E 'lib(avcodec|avformat|avutil|swscale|swresample)|not found'; then exit 1; fi
mv "$build" .deps/vld.so
