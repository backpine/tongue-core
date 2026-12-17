#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp .deps/audio-XXXXXX)
trap 'rm -f "$tmp"' EXIT
cc -std=c17 -O3 -Wall -Wextra -Werror -isystem .deps/usr/include av/audio.c -o "$tmp" -L.deps/usr/lib/x86_64-linux-gnu -Wl,-rpath,'$ORIGIN/usr/lib/x86_64-linux-gnu' -l:libsndfile.so.1 -l:libsoxr.so.0 -lfdk-aac -lm
mv "$tmp" .deps/audio
