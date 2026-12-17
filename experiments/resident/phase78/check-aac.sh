#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
cc -std=c17 -O3 -Wall -Werror -Wextra -isystem .deps/usr/include phase78/native/check-aac.c -o .deps/check-aac -L.deps/usr/lib/x86_64-linux-gnu -Wl,-rpath,'$ORIGIN/usr/lib/x86_64-linux-gnu' -lfdk-aac -lm
