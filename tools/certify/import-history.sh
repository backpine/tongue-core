#!/usr/bin/env bash
# Recover only the immutable studio sources and scores from the AMD checkpoint. No GPU implementation.
set -euo pipefail
cd "$(dirname "$0")/../.."
zip=${1:?Supply the path to tongue-benchmarks-1080p.zip}
out=${2:?Supply a new bundle directory}
revision=9abbc199fe27113d4495907f43c58c5d6fcfc697
mkdir -p .bench
tmp=$(mktemp -d .bench/legacy.XXXXXX)
archive=$tmp/experiments/resident
git archive "$revision" -- experiments/resident/{films,benchmarks/studios.json,alpha/cases.json,features/cases.json,av/cases.mjs,phase6/cases.mjs,phase45/sources.txt,phase78/{generate.mjs,score.mjs,catalog.mjs,studio,results/audit.json}} | tar -x -C "$tmp"
unzip -p "$zip" 44-hevc.mp4 > "$archive/films/loop/input.mp4"
(
  cd "$archive"
  # Reuse the original generator unchanged. Relative paths in the old catalog are intentional.
  bun -e 'import cases from "./phase6/cases.mjs";import added from "./phase78/catalog.mjs";import {generate} from "./phase78/generate.mjs";
  for (const s of added) generate(s,"films/"+s.key);
  console.log(JSON.stringify([...added,...cases].map(s=>({id:s.key,dir:s.film||s.key,frames:s.frames}))));' > cases.json
)
bun tools/certify/history.ts "$archive" "$out"
