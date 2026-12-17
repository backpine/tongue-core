#!/usr/bin/env bash
# Builds the payload of @tongue-core/media-linux-x64: the audio and inspect helpers and the audio
# libraries they load, into packages/media-linux-x64/target/bin.
# Ubuntu 24.04 amd64. Extract signed distro packages locally, without changing system libraries.
set -euo pipefail
cd "$(dirname "$0")"
test "$(dpkg --print-architecture)" = amd64
deps="$PWD/target/.deps"
out="$PWD/../media-linux-x64/target/bin"
mkdir -p "$deps" "$out/lib" "$out/licenses"
(
  cd "$deps"
  while read -r hash deb; do
    version=${deb#*_}
    if ! test -f "$deb"; then apt-get download "${deb%%_*}=${version%_*}"; fi
    printf '%s  %s\n' "$hash" "$deb" | sha256sum --check
    dpkg-deb -x "$deb" .
  done <../../audio.sha256
)
lib="$deps/usr/lib/x86_64-linux-gnu"
for package in libfdk-aac2 libsndfile1 libsoxr0; do
  cp -L "$deps/usr/share/doc/$package/copyright" "$out/licenses/$package.txt"
done
for soname in libfdk-aac.so.2 libsndfile.so.1 libsoxr.so.0; do
  cp -L "$lib/$soname" "$out/lib/$soname"
done
cargo build --locked --release --manifest-path ../../crates/media/Cargo.toml
cp ../../crates/media/target/release/inspect "$out/inspect"
cc -std=c17 -O2 -Wall -Wextra -Werror -isystem "$deps/usr/include" ../../crates/media/audio.c \
  -L"$lib" -Wl,-rpath,'$ORIGIN/lib' -l:libsndfile.so.1 -l:libsoxr.so.0 -lfdk-aac -lm -o "$out/audio"
cd "$out"
# The dependency report is a build check, not part of the payload.
ldd audio inspect > "$deps/media-dependencies.txt"
if grep -E 'not found|lib(avcodec|avutil|avfilter|avformat|avdevice|swresample|swscale|postproc)\.' "$deps/media-dependencies.txt"; then exit 1; fi
sha256sum audio inspect lib/* > manifest.sha256
