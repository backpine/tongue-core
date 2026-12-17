#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -s .lab/p45/guard.so
if bun phase45/run.mjs control camera >.lab/p45/control.log 2>&1; then echo "The reference didn't trip the guard" >&2;exit 1;fi
grep -q 'INPUT_GUARD avformat_open_input' .lab/p45/control.log
strace -f -qq -e trace=execve,execveat -s 270 -o .lab/p45/exec.trace bun phase45/run.mjs audit >.lab/p45/audit.log 2>&1
