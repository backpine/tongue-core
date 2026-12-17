#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -f .lab/p3/audit.so || bash phase3/guard.sh
if bun phase3/run.mjs control signal >.lab/p3/control.log 2>&1; then
  echo "The guard did not reject Phase 2" >&2
  exit 1
fi
grep -q 'PHASE3_GUARD avcodec_find_encoder_by_name' .lab/p3/control.log
strace -f -q -e trace=execve,execveat -s 260 -o .lab/p3/calls.log bun phase3/run.mjs audit >.lab/p3/verified.log 2>&1
