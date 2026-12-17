#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
TONGUE_ONLY_NATIVE=1 bash build.sh
bash av/build.sh
cc -std=c17 -O3 -Wall -Werror -Wextra -DTONGUE_VLD -I.deps -Inative phase78/native/prepare.c -o .deps/prepare.new -L.deps -l:vld.so -Wl,-rpath,'$ORIGIN' $(pkg-config --cflags --libs epoxy gbm libwebp)
mv .deps/prepare.new .deps/prepare
bash phase78/check-aac.sh
