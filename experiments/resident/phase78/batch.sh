#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
group=$1
shift
phase78/on "strace -s 300 -f -qq -e trace=execve,execveat,openat -o .lab/$group.trace bun phase78/render.mjs suite made $*" > ".lab/p78/$group.log" 2>&1
tail -6 ".lab/p78/$group.log"
