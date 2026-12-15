#!/usr/bin/env bash
# AMD lab comparison, always outside the shipping renderer. Requires Linux amd64 and the archived lab's build prerequisites.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
cd "$root"
bundle=$(realpath "${1:?bundle}")
dest=$(realpath -m "${2:?fresh destination}")
mkdir "$dest"
cp -r "$bundle" "$dest/projects"
stage=$(mktemp -d "$root/.bench/experiment.XXXXXX")
git archive 9abbc199fe27113d4495907f43c58c5d6fcfc697 experiments/resident | tar -x -C "$stage"
for name in crates packages node_modules tsconfig.base.json; do ln -s "$root/$name" "$stage/$name"; done
cd "$stage/experiments/resident"
# The lab SDK guarded all exports at 1080p. Its AVC backend already accepts smaller frames for previews.
sed -i 's/size.width !== 1920 || size.height !== 1080/size.width !== 320 || size.height !== 180/' sdk/src/render/pipeline.ts
# VA preview encoding requires >=128 lines. Request a 2x preview for these tiny clips.
# Restrict the lab decoder's existing resize shader to the extra 160x90 -> 320x180 combination.
sed -i 's|^  const width = Math.floor.*|  const width = Math.max(320, Math.floor(fit.width / 16) * 16);|' sdk/src/import/native-prep.ts
sed -i 's@[(]unsigned[)]w <= info->width .*height .*@$GEOMETRY@' phase6/native/engine.c
sed -i 's/[$]GEOMETRY/((w == 320 \&\& h == 180 \&\& info->width == 160 \&\& info->height == 90) || ((unsigned)w <= info->width \&\& (unsigned)h <= info->height)) \&\&/' phase6/native/engine.c
mkdir .deps
(
  cd .deps
  apt-get download libva-dev libfdk-aac-dev libfdk-aac2 libsndfile1-dev libsoxr-dev
  for d in *.deb; do dpkg-deb -x "$d" .; done
)
bash phase78/build.sh
# Use the original library allowlist. Mount the installed workspace read-only for module resolution.
sed -e '/^while read -r hash/,/^test -s films/d' -e 's@^root=.*@root='"$root"'@' \
  -e 's@ -v "$root:$root:ro"@ -v "$root:$root:ro" -v "'"$dest:$dest"':rw"@' phase78/runtime.sh >phase78/compare.sh
bash phase78/compare.sh
cid=$(cat .lab/p78/cid)
trap 'docker stop -t 1 "$cid" >/dev/null' EXIT
failed=0
for film in "$dest"/projects/*/film.tsx; do
  id=$(basename "$(dirname "$film")")
  if ! timeout 90 docker exec -e TONGUE_MEDIA_CACHE="$dest/cache" "$cid" strace -f -qq -s 400 -e trace=execve,execveat,openat \
      -o "$dest/$id.trace" bun cli/src/bin.ts render "$film" --resident --workers 1 --encoder vaapi-h264 --qp 12 \
      --out "$dest/$id.mp4" --json >"$dest/$id.json" 2>"$dest/$id.log"; then
    echo "$id failed" >&2
    failed=1
  fi
done
exit "$failed"
