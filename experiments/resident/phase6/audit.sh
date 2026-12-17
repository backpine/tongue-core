#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -s .lab/p6/guard.so
if bun phase6/run.mjs control camera >.lab/p6/control.log 2>&1; then echo "Control should trip decoder guard" >&2;exit 1;fi
grep -q 'DECODE_GUARD av_hwdevice_ctx_create' .lab/p6/control.log
strace -f -qq -s 300 -e trace=execve,execveat,openat -o .lab/p6/exec.trace bun phase6/run.mjs audit >.lab/p6/audit.log 2>&1
