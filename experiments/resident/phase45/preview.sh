#!/bin/bash
# Review only. One shared proxy per byte-identical pair. Preserve the original AAC payloads.
set -euo pipefail
cd "$(dirname "$0")/../out/p45"
render_preview(){
 set -eu
 local key=${1%-n.mp4}
 cmp "$key-p.mp4" "$key-n.mp4"
 ffmpeg -nostdin -v error -xerror -y -threads 2 -i "$1" -map 0:v -map 0:a -vf 'scale=1024:576:flags=lanczos,setsar=1' -pix_fmt yuv420p -c:v libx264 -threads 4 -crf 18 -preset veryfast -movflags +faststart -c:a copy "$key-view.mp4"
 echo "$key"
}
export -f render_preview
printf '%s\n' *-n.mp4 | xargs -n 1 -P 2 bash -c 'render_preview "$1"' _
