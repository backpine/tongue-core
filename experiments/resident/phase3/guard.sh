#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .lab/p3
cc -D_GNU_SOURCE -std=c17 -O2 -Wall -Werror -isystem .deps/usr/include -shared -fPIC phase3/guard.c tests/no-readback.c -ldl -o .lab/p3/audit-new.so
mv .lab/p3/audit-new.so .lab/p3/audit.so
