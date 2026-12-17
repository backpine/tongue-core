#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .lab/p6
cc -D_GNU_SOURCE -std=c17 -O2 -Wall -Werror -isystem .deps/usr/include -shared -fPIC \
 phase6/guard.c phase45/guard.c phase3/guard.c tests/no-readback.c -ldl -o .lab/p6/build-guard.so
mv .lab/p6/build-guard.so .lab/p6/guard.so
