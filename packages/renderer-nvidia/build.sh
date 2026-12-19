#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p target/{bin,.deps/ffnvcodec}
(
  cd target/.deps
  for header in dynlink_cuda.h dynlink_cuviddec.h dynlink_nvcuvid.h nvEncodeAPI.h; do
    test -s "ffnvcodec/$header" || curl -fsSL "https://raw.githubusercontent.com/FFmpeg/nv-codec-headers/n13.0.19.0/include/ffnvcodec/$header" -o "ffnvcodec/$header"
  done
  debs=(libepoxy-dev_1.5.10-1build1_amd64.deb lib{egl,gl}-dev_1.7.0-1build1_amd64.deb libvpx-dev_1.14.0-1ubuntu2.3_amd64.deb)
  for deb in "${debs[@]}"; do
    test -f "$deb" || apt-get download "${deb%%_*}=$(cut -d_ -f2 <<<"$deb")"
  done
  sha256sum -c ../../headers.sha256
  for deb in "${debs[@]}"; do dpkg-deb -x "$deb" .; done
)
# Both providers attach to the same GLES raster and read the same packet ABI.
# Compile the shared conversion/preview code against our device.h.
cp ../renderer-amd/native/convert.c target/.deps/
# Link the shared Rust raster against the versioned GLVND runtime libraries.
echo 'INPUT ( libEGL.so.1 )' >target/.deps/libEGL.so
echo 'INPUT ( libGLESv2.so.2 )' >target/.deps/libGLESv2.so
cargo build --locked --release --lib --manifest-path ../../crates/media/Cargo.toml
LIBRARY_PATH="$PWD/target/.deps${LIBRARY_PATH:+:$LIBRARY_PATH}" cargo rustc --crate-type cdylib \
  --manifest-path ../../crates/gpu-raster/Cargo.toml --release --lib --locked
cp ../../crates/gpu-raster/target/release/libgpu_raster.so target/bin/
cp ../../crates/media/target/release/libtongue_input.so target/bin/
python3 - <<'PY'
from pathlib import Path
import json
with open('target/.deps/shaders.h','w') as out:
    for file in sorted(Path('../renderer-amd/native/shaders').glob('*')):
        print('static const char '+file.name.replace('.','_')+'[] = '+json.dumps(file.read_text())+';',file=out)
PY
cc -std=c17 -O3 -Wall -Wextra -Werror -fPIC -shared -Wl,-z,defs \
  -isystem target/.deps -isystem target/.deps/usr/include -Inative native/*.c target/.deps/convert.c \
  -ldl -l:libepoxy.so.0 -l:libcuda.so.1 -l:libnvcuvid.so.1 -l:libnvidia-encode.so.1 \
  -Ltarget/bin -ltongue_input -Wl,-rpath,'$ORIGIN' -o target/bin/libtongue_nvidia.so
cd target/bin
sha256sum libtongue_nvidia.so libtongue_input.so libgpu_raster.so > nvidia.sha256
