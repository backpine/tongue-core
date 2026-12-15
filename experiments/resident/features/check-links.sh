#!/usr/bin/env bash
# Validate all originals and both AVC compatibility streams on the CDN.
set -euo pipefail
cd "$(dirname "$0")/.."
suite=features
expected_count=12
if [[ ${TONGUE_SUITE:-} == alpha ]]; then
  suite=alpha
  expected_count=$(jq 'length * 2' alpha/cases.json)
fi
mkdir -p "out/$suite"
dir=$(mktemp -d "$PWD/out/$suite/check-XXXX")
trap 'rm -rf "$dir"' EXIT
jq -e --argjson count "$expected_count" 'length == $count' "$suite"/results/urls.json >/dev/null
while read -r key url; do
  [[ "$url" =~ ^https://media\.tongue\.dev/[a-z0-9]+$ && "$key" =~ ^[a-z]+-(native|resident)(-avc)?$ ]]
  code=$(curl -sSLf --retry 2 --range 1200-1231 -o /dev/null -w '%{http_code}' "$url")
  [[ "$code" == 206 ]]
  if [[ "$key" = *-avc ]]; then
    expected=$(jq -er --arg name "$key" '.compatibility[$name].sha256' "$suite"/results/summary.json)
  else
    expected=$(jq -er --arg studio "${key%-*}" --arg side "${key#*-}" '.[$studio][$side].sha256' "$suite"/results/quality.json)
  fi
  curl -sSLf --retry 2 "$url" -o "$dir/$key.mp4"
  actual=$(sha256sum "$dir/$key.mp4"|cut -d' ' -f1)
  [[ "$actual" == "$expected" ]]
  if [[ -e "out/$suite/$key.mp4" ]]; then
    cmp "$dir/$key.mp4" "out/$suite/$key.mp4"
  else
    mv -n "$dir/$key.mp4" "out/$suite/$key.mp4"
  fi
  echo "$key $code $actual"
done < <(jq -r 'to_entries[] | [.key,.value] | @tsv' "$suite"/results/urls.json)
