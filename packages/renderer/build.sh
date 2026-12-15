#!/usr/bin/env bash
# Ubuntu 24.04 amd64. Extract signed distro packages locally, without changing system libraries.
set -euo pipefail
cd "$(dirname "$0")"
test "$(dpkg --print-architecture)" = amd64
target="$PWD/target"
mkdir -p "$target"/{.deps,bin/lib}
(
  cd "$target/.deps"
  while read -r hash deb; do
    version=${deb#*_}
    if ! test -f "$deb"; then apt-get download "${deb%%_*}=${version%_*}"; fi
    printf '%s  %s\n' "$hash" "$deb" | sha256sum --check
    dpkg-deb -x "$deb" .
  done <../../audio.sha256
)
lib="$target/.deps/usr/lib/x86_64-linux-gnu"
mkdir -p "$target/bin/licenses"
for package in libfdk-aac2 libsndfile1 libsoxr0; do
  cp -L "$target/.deps/usr/share/doc/$package/copyright" "$target/bin/licenses/$package.txt"
done
for soname in libfdk-aac.so.2 libsndfile.so.1 libsoxr.so.0; do
  cp -L "$lib/$soname" "$target/bin/lib/$soname"
done
cargo build --locked --release --manifest-path ../../crates/media/Cargo.toml
cp ../../crates/media/target/release/inspect "$target/bin/inspect"
cc -std=c17 -O2 -Wall -Wextra -Werror -isystem "$target/.deps/usr/include" ../../crates/media/audio.c \
  -L"$lib" -Wl,-rpath,'$ORIGIN/lib' -l:libsndfile.so.1 -l:libsoxr.so.0 -lfdk-aac -lm -o "$target/bin/audio"
cd "$target/bin"
ldd audio inspect > dependencies.txt
if grep -E 'not found|lib(avcodec|avutil|avfilter|avformat|avdevice|swresample|swscale|postproc)\.' dependencies.txt; then exit 1; fi
sha256sum audio inspect lib/* > manifest.sha256
