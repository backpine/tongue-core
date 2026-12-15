#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p .deps
bash phase45/build.sh
for p in sdk cli; do
  if [[ ! -e "$p/node_modules" ]]; then ln -s "../../../packages/$p/node_modules" "$p/node_modules"; fi
done
python3 - <<'PY'
from pathlib import Path
import json
with open('.deps/shaders.h','w') as h:
 for shader in sorted(Path('native/shaders').glob('*')):
    h.write('static const char '+shader.name.replace('.','_')+'[]='+json.dumps(shader.read_text())+';\n')
PY
# Replace the shared object atomically so an in-flight render retains its mapping.
if [[ ${TONGUE_ONLY_NATIVE:-0} != 1 ]]; then
bridge=$(mktemp .deps/media-XXXXXX)
trap 'rm -f "$bridge"' EXIT
cc -std=c17 -O3 -Wall -Wextra -Werror -fPIC -shared -Wl,-z,defs -I.deps -isystem .deps/usr/include native/*.c -o "$bridge" $(pkg-config --cflags --libs libavcodec libavformat libavutil epoxy libdrm) -l:libva.so.2 -l:libva-drm.so.2 -L.deps -ltongue_input -Wl,-rpath,'$ORIGIN'
mv -f "$bridge" .deps/media.so
fi
RUSTFLAGS="-C target-cpu=x86-64-v3" cargo build --manifest-path gpu-raster/Cargo.toml --release --lib --locked
bash phase6/build.sh
