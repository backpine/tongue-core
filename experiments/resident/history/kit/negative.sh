#!/usr/bin/env bash
# Ensure the checker catches plausible bad outputs, even with the right dimensions and duration.
set -eu
cd "$(dirname "$0")"
dir=$(mktemp -d /tmp/tongue-faults.XXXXXXXX)
trap 'rm -rf -- "$dir"' EXIT
runner=(bun check.mjs)
"${runner[@]}" cpu "$dir/good" >/dev/null
file="$dir/good/clock-out.mp4"
"${runner[@]}" verify "$dir/valid" "$file" > /dev/null
fail_case(){
  local name=$1 expected=$2 route=$3 input=$4
  if "${runner[@]}" "$route" "$dir/$name" "$input" >"$dir/$name.out"; then echo "FALSE PASS $name"; exit 1; fi
  grep -Fq "$expected" "$dir/$name/report.json" || { cat "$dir/$name.out"; exit 1; }
  echo "Detected $name ($expected)"
}
ffmpeg -v error -i "$file" -filter_complex '[0:v]split[a][b];[a][b]freezeframes=first=22:last=22:replace=21[v]' -map '[v]' -map 0:a -c:v libx264 -crf 12 -c:a copy -movflags +faststart "$dir/freeze.mp4"
fail_case freeze 'frame ID 21 at 22' verify "$dir/freeze.mp4"
ffmpeg -v error -i "$file" -af 'adelay=20:all=1,atrim=end_sample=153600' -c:v copy -c:a aac -b:a 320k -movflags +faststart "$dir/delay.mp4"
fail_case delay 'audio offset over 1 ms' verify "$dir/delay.mp4"
ffmpeg -v error -i "$file" -map 0:v -c copy -movflags +faststart "$dir/silent.mp4"
fail_case silent 'stream layout or codec' verify "$dir/silent.mp4"
fail_case 'missing-gpu' 'ENOENT' vaapi "$dir/absent"
fail_case 'unknown-route' 'expected CUDA ordinal' cuda 'no-device'
