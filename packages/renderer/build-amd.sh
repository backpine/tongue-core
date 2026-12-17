#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p target/.deps
# libtongue_input comes from the media crate; the media payload itself is built by build.sh.
cargo build --locked --release --manifest-path ../../crates/media/Cargo.toml
bin=$PWD/../renderer-amd/target/bin
mkdir -p "$bin"
deps=$PWD/target/.deps
(
  cd "$deps"
  deb=libva-dev_2.20.0-2ubuntu0.2_amd64.deb
  if ! test -f "$deb"; then apt-get download libva-dev=2.20.0-2ubuntu0.2; fi
  echo "eb5db2ea52d6da9e28821ca260235dc1ef7520e05276b6856a9145ba0267474c  $deb" | sha256sum --check
  dpkg-deb -x "$deb" .
)
cargo rustc --crate-type cdylib --manifest-path ../../crates/gpu-raster/Cargo.toml --release --lib --locked
cp ../../crates/gpu-raster/target/release/libgpu_raster.so "$bin/"
cp ../../crates/media/target/release/libtongue_input.so "$bin/"
python3 - "$deps/shaders.h" <<'PY'
from pathlib import Path
import json,sys
with open(sys.argv[1],"w") as out:
    for file in sorted(Path("../renderer-amd/native/shaders").glob("*")):
        print("static const char "+file.name.replace(".","_")+"[] = "+json.dumps(file.read_text())+";",file=out)
PY
cc -std=c17 -O3 -Wall -Wextra -Werror -fPIC -shared -Wl,-z,defs -DGST_USE_UNSTABLE_API \
   -I"$deps" -isystem "$deps/usr/include" ../renderer-amd/native/*.c -o "$bin/libtongue_amd.so" \
   $(pkg-config --cflags --libs gstreamer-codecparsers-1.0 epoxy libdrm gbm) -l:libva.so.2 -l:libva-drm.so.2 \
   -L"$bin" -ltongue_input -Wl,-rpath,'$ORIGIN'
cd "$bin"
ldd ./*.so > "$deps/amd-dependencies.txt"
if grep -E 'not found|lib(avcodec|avutil|avfilter|avformat|avdevice|swresample|swscale|postproc)\.' "$deps/amd-dependencies.txt"; then exit 1; fi
sha256sum libtongue_amd.so libtongue_input.so libgpu_raster.so > amd.sha256
