#!/usr/bin/env bash
# Run on Apple silicon. The shipped binaries need only system frameworks.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "$(uname -sm)" == "Darwin arm64" ]]
export MACOSX_DEPLOYMENT_TARGET=14.0 LC_ALL=C
apple=packages/renderer-apple
bin=$apple/target/bin
mkdir -p "$bin"
cargo build --release --locked --manifest-path crates/raster/Cargo.toml
cargo build --release --locked --manifest-path crates/media/Cargo.toml
cargo rustc --release --locked --manifest-path crates/gpu-raster/Cargo.toml --lib --crate-type staticlib
cp crates/media/target/release/{libtongue_input.dylib,inspect} "$bin/"
install_name_tool -id @loader_path/libtongue_input.dylib "$bin/libtongue_input.dylib"
codesign --force --sign - "$bin/libtongue_input.dylib"
bun "$apple/native/shader.ts" > "$apple/target/shader.h"
clang -O3 -Wall -Werror -fobjc-arc -dynamiclib -I"$apple/target" "$apple"/native/*.m \
  -Wl,-force_load,crates/gpu-raster/target/release/libgpu_raster.a -L"$bin" -ltongue_input \
  -framework Foundation -framework Metal -framework CoreGraphics -framework CoreVideo \
  -framework CoreMedia -framework VideoToolbox -framework Security \
  -Wl,-install_name,@loader_path/libtongue_apple.dylib -o "$bin/libtongue_apple.dylib"
clang -O2 -Wall -Werror "$apple/native/audio.c" -framework CoreFoundation -framework AudioToolbox -o "$bin/audio"
cd "$bin"
LC_ALL=C shasum -a 256 libtongue_apple.dylib libtongue_input.dylib inspect audio > apple.sha256
cd ../../../..
bun scripts/release/apple.ts build
mkdir -p dist
COPYFILE_DISABLE=1 tar -czf dist/apple-arm64.tar.gz -C "$apple/target" bin build.sha256
shasum -a 256 dist/apple-arm64.tar.gz > dist/apple-arm64.tar.gz.sha256
