#!/usr/bin/env bash
# Browser-only AVC copies. Keep comparison metrics on the original HEVC files.
set -euo pipefail
cd "$(dirname "$0")/../out/features"
for side in native resident; do
  ffmpeg -nostdin -v error -xerror -y -i "hevc-$side.mp4" -map 0:v -map 0:a -c:a copy \
    -c:v libx264 -threads 5 -preset fast -crf 10 -pix_fmt yuv420p -g 30 \
    -movflags +faststart "hevc-$side-avc.mp4"
done
