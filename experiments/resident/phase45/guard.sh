#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p .lab/p45
cc -D_GNU_SOURCE -std=c17 -O2 -Wall -Werror -isystem .deps/usr/include -shared -fPIC phase45/guard.c phase3/guard.c tests/no-readback.c -ldl -o .lab/p45/guard.so
cc -O2 -Wall -Werror -o .lab/p45/oracle phase45/oracle.c $(pkg-config --cflags --libs libavcodec libavformat libavutil)
