#!/bin/bash
# Converted for browser review only, outside renderer timings.
set -euo pipefail
cd "$(dirname "$0")/../out/p6"
preview(){
 set -eu
 local key=${1%-n.mp4}
 ffmpeg -nostdin -v error -xerror -y -threads 2 -i "$1" -map 0:v -map 0:a -vf 'scale=1024:576:flags=lanczos,setsar=1' -pix_fmt yuv420p -c:v libx264 -threads 4 -crf 18 -preset veryfast -movflags +faststart -c:a copy "$key-view.mp4"
 echo "$key"
}
export -f preview
printf '%s\n' *-n.mp4 | xargs -n 1 -P 2 bash -c 'preview "$1"' _
mask(){
 local file=(../../.lab/p45/media/originals/"$2"*)
 ffmpeg -nostdin -v error -xerror -y -c:v libvpx-vp9 -threads 2 -i "${file[0]}" -i "$1-n.mp4" -map 0:v -map 1:a -c:a copy -vf "alphaextract,format=gray,pad=1920:1080:$3:$4:black,scale=1024:576:in_range=full:out_range=tv,format=yuv420p,setsar=1,fps=30,tpad=stop_mode=clone:stop_duration=2,trim=end_frame=$5" -c:v libx264 -threads 4 -preset veryfast -crf 16 -movflags +faststart "$1-mask.mp4"
}
mask flight d4d515612 0 0 294
mask iris 0588af858 420 0 180
mask ladder f5cecd624 146 250 180
mask broadcast 95dcb856d 34 746 180
