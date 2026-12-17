#!/usr/bin/env bash
# Include the matching Ubuntu sources and notices with the shipped audio libraries, in
# packages/media-linux-x64/target. The pinned paths and hashes are in its audio-sources.sha256.
set -euo pipefail
cd "$(dirname "$0")/../media-linux-x64"
mkdir -p target/sources target/bin/licenses
cp /usr/share/common-licenses/{LGPL-2,LGPL-2.1,GPL-2,GPL-3,Apache-2.0} target/bin/licenses/
while read -r sha path; do
  file="target/sources/${path##*/}"
  if [[ ! -f $file ]]; then
    curl --fail --silent --show-error --retry 2 --max-time 90 \
      "https://archive.ubuntu.com/ubuntu/pool/$path" -o "$file.part"
    printf '%s  %s\n' "$sha" "$file.part" | sha256sum --check --quiet
    mv "$file.part" "$file"
  fi
  printf '%s  %s\n' "$sha" "$file" | sha256sum --check --quiet
done < audio-sources.sha256
