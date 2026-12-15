#!/usr/bin/env bash
# Run a single cold suite with no inherited editor state.
set -euo pipefail
cd "$(dirname "$0")/.."
base=.lab/p78
test ! -e "$base/jobs/suite"
test ! -e out/p78/suite
for stage in base made review;do
  if [[ "$stage" == review ]];then
    args="phase78/review.mjs suite"
  else
    args="phase78/render.mjs suite $stage"
  fi
  phase78/on "strace -s 300 -f -qq -e trace=execve,execveat,openat -o .lab/final-$stage.trace bun $args" 2>&1 |tee "$base/final-$stage.log"
done
