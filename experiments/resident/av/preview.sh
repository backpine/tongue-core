#!/bin/bash
# Post-production comparison only. AAC is decoded once to PCM, without gain adjustment.
set -euo pipefail
cd "$(dirname "$0")/../out/av"
preview(){
 local k=$1
 if [[ ! -f $k-view.mp4 ]]; then
 ffmpeg -nostdin -v error -y -threads 2 -i "$k-a.mp4" -threads 2 -i "$k-b.mp4" -filter_complex_threads 2 -filter_complex '[0:v]settb=1/30,setpts=N,scale=832:468:flags=lanczos,setsar=1[l];[1:v]settb=1/30,setpts=N,scale=832:468:flags=lanczos,setsar=1[r];[l][r]hstack=inputs=2:shortest=1[v]' -map '[v]' -an -c:v libx264 -threads 4 -crf 17 -pix_fmt yuv420p -preset veryfast -movflags +faststart "$k-temp.mp4"
 mv "$k-temp.mp4" "$k-view.mp4"
 fi
 echo "$k"
}
export -f preview
printf "%s\n" "$@" | xargs -P 3 -n 1 bash -c 'preview "$1"' _
