#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p .deps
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
cc -std=c17 -O3 -Wall -Wextra -Werror -fPIC -shared -Wl,-z,defs -I.deps native/*.c -o .deps/media.so $(pkg-config --cflags --libs libavcodec libavformat libavutil epoxy libdrm)
RUSTFLAGS="-C target-cpu=x86-64-v3" cargo build --manifest-path gpu-raster/Cargo.toml --release --lib --locked
