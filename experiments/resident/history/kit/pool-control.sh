#!/usr/bin/env bash
# Reproduce the local VAAPI pool/threading observation. This is a diagnostic.
set -eu
cd "$(dirname "$0")"
device=${1:?Give the VAAPI render node}
dir=$(mktemp -d /tmp/tongue-pool.XXXXXXXX)
trap 'rm -rf -- "$dir"' EXIT
for t in 0 1 2 3 3 2 1 0 1 0 3 2; do
  dec=()
  if [ $((t&1)) = 1 ]; then dec+=(-extra_hw_frames 16); fi
  if [ $((t&2)) = 2 ]; then dec+=(-threads 2); fi
  file="$dir/test.mp4"
  code=0
  rm -f "$file"
  timeout 30 ffmpeg -nostdin -n -v error -init_hw_device "vaapi=hw:$device" -filter_hw_device hw -hwaccel vaapi -hwaccel_device hw -hwaccel_output_format vaapi "${dec[@]}" -i clock.mp4 -vf scale_vaapi=w=320:h=192:format=nv12 -c:v h264_vaapi -rc_mode CQP -qp 16 -g 60 -profile:v high -color_range tv -colorspace bt709 -color_trc bt709 -color_primaries bt709 -movflags +faststart "$file" || code=$?
  count=$(ffprobe -v error -show_entries stream=nb_frames -of csv=p=0 "$file" || echo unavailable)
  echo "Options ${dec[*]:-default} exit $code frames $count"
done
