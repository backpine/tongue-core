#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
target="$PWD/.deps/input-target"
cargo build --manifest-path phase45/reader/Cargo.toml --target-dir "$target" --release --locked
for name in libtongue_input.so inspect; do
 cp "$target/release/$name" ".deps/$name.$$.new"
 mv ".deps/$name.$$.new" ".deps/$name"
done
