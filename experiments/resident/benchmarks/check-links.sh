#!/usr/bin/env bash
# Fetch the published MP4s on a fresh checkout and verify range support and hashes.
# Never replace an existing render.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p out
download=$(mktemp -d "$PWD/out/fetch-XXXX")
trap 'rm -rf "$download"' EXIT
jq -e 'length == 8' results/urls.json > /dev/null
while read -r key url; do
  [[ "$url" =~ ^https://media\.tongue\.dev/[a-z0-9]+$ && "$key" =~ ^[a-z]+-(native|resident)$ ]]
  code=$(curl -sSLf --retry 2 --range 1200-1231 -o /dev/null -w '%{http_code}' "$url")
  [[ "$code" == 206 ]]
  expected=$(jq -er --arg studio "${key%-*}" --arg side "${key#*-}" '.[$studio][$side].sha256' results/quality.json)
  curl -sSLf --retry 2 "$url" -o "$download/$key.mp4"
  actual=$(sha256sum "$download/$key.mp4" | cut -d' ' -f1)
  [[ "$actual" == "$expected" ]]
  if [[ -e "out/$key.mp4" ]]; then
    cmp "$download/$key.mp4" "out/$key.mp4"
  else
    mv -n "$download/$key.mp4" "out/$key.mp4"
  fi
  echo "$key $code $actual"
done < <(jq -r 'to_entries[] | [.key,.value] | @tsv' results/urls.json)
