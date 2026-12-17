#!/usr/bin/env bash
set -eu
repo=$(cd "${1:?Pass the path to tongue-core}" && pwd)
src=$(cd "$(dirname "$0")" && pwd)
d=$(mktemp -d /tmp/tongue-study.XXXXXXXX)
printf 'Study directory is %s\n' "$d"
mkdir -p "$d/packages/sdk" "$d/tools/render-bench"
ln -s "$repo/node_modules" "$d/node_modules"
ln -s "$repo/packages/sdk/node_modules" "$d/packages/sdk/node_modules"
cp -R "$repo"/packages/sdk/{src,package.json} "$d/packages/sdk/"
cp "$repo"/tools/render-bench/{child,request}.ts "$d/tools/render-bench/"
cp -R "$repo/tools/render-bench/films/everything" "$d/film"
cp "$src"/{trial.rs,shim.c,run.py,compare.py,adapter.ts,summarize.py} "$d/"
cd "$d"
cc -O3 -fPIC -c shim.c -o shim.o
rustc --edition=2021 --crate-type=cdylib -O trial.rs -C link-arg=shim.o -lavformat -lavcodec -lavutil -o trial.so
sed -i '/^export function openEncoder(.* {/a\  if(native) return trial(target);' packages/sdk/src/encode/encoders.ts
cat adapter.ts >> packages/sdk/src/encode/encoders.ts
export TONGUE_STUDY_LIB="$d/trial.so"
python3 run.py cli 20 60 1
python3 run.py lib 20 60 1
python3 compare.py
python3 summarize.py
printf 'Results in %s\n' "$d"
