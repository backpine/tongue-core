#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
phase78/on "strace -s 300 -f -qq -e trace=execve,execveat,openat -o .lab/preview$1.trace bun phase78/review.mjs suite" > ".lab/p78/preview$1.log" 2>&1
tail -4 ".lab/p78/preview$1.log"
