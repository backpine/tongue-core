#!/usr/bin/env bash
# Only run for an approved gallery publication. Save receipts outside Git.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .lab/v2/receipts
for name in "$@"; do
  [[ $name =~ ^(cadence|detail|rewind|hevc|parallel)-(native|resident)(-avc)?$ ]]
  file="out/features/$name.mp4"
  receipt=".lab/v2/receipts/$name.json"
  if [[ ! -f "$receipt" ]]; then
    tongue-pro asset upload "$file" --workspace qmrj86gzp5f6 --folder dvkfc22mc2at --filename "amd-$name.mp4" --json >"$receipt.progress"
    tail -1 "$receipt.progress" | jq -e '.asset | select(.status=="ready")' >"$receipt.tmp"
    mv "$receipt.tmp" "$receipt"
  fi
  test "$(jq -r .sha256 "$receipt")" = "$(sha256sum "$file" |cut -d' ' -f1)"
  echo "$name $(jq -er .url "$receipt")"
done
