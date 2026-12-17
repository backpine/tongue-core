#!/usr/bin/env bash
# Run explicitly after checking the preview pairs.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .lab/alpha/receipts
for name in "$@"; do
  [[ $name =~ ^(iris|ladder|broadcast|flight)-(native|resident)$ ]]
  file="out/alpha/$name.mp4"
  receipt=".lab/alpha/receipts/$name.json"
  if [[ ! -f "$receipt" ]]; then
    resume=()
    if [[ -s "$receipt.progress" ]]; then
      id=$(head -1 "$receipt.progress" | jq -r '.assetId // empty')
      if [[ -n "$id" ]]; then resume=(--id "$id"); fi
    fi
    tongue-pro asset upload "$file" "${resume[@]}" --workspace qmrj86gzp5f6 --folder dvkfc22mc2at --filename "alpha-$name.mp4" --json >>"$receipt.progress"
    tail -1 "$receipt.progress" | jq -e '.asset | select(.status=="ready")' >"$receipt.tmp"
    mv "$receipt.tmp" "$receipt"
  fi
  test "$(jq -r .sha256 "$receipt")" = "$(sha256sum "$file" | cut -d' ' -f1)"
  echo "$name $(jq -er .url "$receipt")"
done
