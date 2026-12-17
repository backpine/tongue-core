#!/usr/bin/env bash
# Build only in a fresh temporary directory. Print the .so path to stdout.
set -eu
repo=$(cd "${1:?Pass your tongue-core checkout}" && pwd)
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d /tmp/tongue-texture.XXXXXXXX)
for crate in raster gpu-raster; do
  mkdir -p "$work/crates/$crate"
  cp -r "$repo/crates/$crate"/{Cargo.toml,Cargo.lock,src} "$work/crates/$crate/"
done
cd "$work"
git apply --check "$here/release-replaced-texture.patch"
git apply "$here/release-replaced-texture.patch"
RUSTFLAGS='-C target-cpu=x86-64-v3' cargo build --locked --offline --manifest-path crates/gpu-raster/Cargo.toml --release --lib --target-dir "$work/target"
printf '%s\n' "$work/target/release/libgpu_raster.so"
