#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p target/.deps
# libtongue_input comes from the media crate; the media payload itself is built by build.sh.
cargo build --locked --release --manifest-path ../../crates/media/Cargo.toml
bin=$PWD/../renderer-cpu/target/bin
mkdir -p "$bin"
deps=$PWD/target/.deps
(
  cd "$deps"
  while read -r hash deb; do
    version=${deb#*_}
    version=${version%_*}
    if ! test -f "$deb"; then apt-get download "${deb%%_*}=${version//%3a/:}"; fi
    printf '%s  %s\n' "$hash" "$deb" | sha256sum --check
    dpkg-deb -x "$deb" .
  done <../../video.sha256
)
cp ../../crates/media/target/release/libtongue_input.so "$bin/"
c++ -std=c++20 -O3 -Wall -Wextra -Werror -fPIC -shared -Wl,-z,defs -isystem "$deps/usr/include" ../renderer-cpu/native/*.cpp \
  -o "$bin/libtongue_cpu.so" -l:libopenh264.so.7 -l:libde265.so.0 -l:libvpx.so.9 -l:libyuv.so.0 -l:libx264.so.164 -l:libx265.so.199 \
  -L"$bin" -ltongue_input -Wl,-rpath,'$ORIGIN'
cd "$bin"
ldd libtongue_cpu.so > "$deps/cpu-dependencies.txt"
if grep -E 'not found|lib(avcodec|avutil|avfilter|avformat|avdevice|swresample|swscale|postproc)\.' "$deps/cpu-dependencies.txt"; then exit 1; fi
sha256sum libtongue_cpu.so libtongue_input.so > cpu.sha256
