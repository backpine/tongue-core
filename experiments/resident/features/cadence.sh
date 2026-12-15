#!/usr/bin/env bash
# Create a source file with exact, nonuniform PTS. 180 ticks are used in
# the gallery. The independent marker test also exercises the sparse tail.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .lab/v2
bun cli/src/bin.ts render films/dial/film.tsx --resident --qp 4 --out "$PWD/.lab/v2/dial.mp4" --json
ffmpeg -v error -y -i .lab/v2/dial.mp4 -an -vf "select='if(lt(n,30),not(mod(n,3)),if(lt(n,60)+between(n,90,119),not(mod(n,2)),1))'" \
  -fps_mode vfr -c:v libx264 -crf 8 -preset veryfast -g 30 -colorspace bt709 -color_trc bt709 -color_primaries bt709 -color_range tv .lab/v2/cadence.mp4
