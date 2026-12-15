#!/usr/bin/env bash
# Maintainer-only fixture generation. The clean runtime consumes the committed access units.
set -euo pipefail
cd "$(dirname "$0")"
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
for codec in 264 265; do
  format=h264; if test "$codec" = 265; then format=hevc; fi
  ffmpeg -v error -f lavfi -i testsrc2=size=160x90:rate=30:duration=1 -threads 1 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv -c:v libx"$codec" \
    -x"$codec"-params aud=1:bframes=0:keyint=15:scenecut=0:repeat-headers=1 -f "$format" "$dir/$codec"
done
python3 - "$dir" <<'PY'
from pathlib import Path
import re,struct,sys
for codec,aud in [('264',b'\x09'),('265',b'\x46')]:
    source=(Path(sys.argv[1])/codec).read_bytes()
    frames=re.split(b'(?=\x00\x00\x00\x01'+aud+b')',source)
    assert len(frames)==31 and frames[0]==b''
    with open(codec+'.bin','wb') as out:
        for i,packet in enumerate(frames[1:]):
            out.write(struct.pack('>IB',len(packet),int(i%15==0))+packet)
PY
