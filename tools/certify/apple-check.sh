#!/usr/bin/env bash
# Validate native candidates on the Mac. Only the approved AAC replay needs x86 FMA.
set -euo pipefail
reference=$1
out=$2
build=$3
docker build --platform linux/amd64 -t tongue-reference:local - < tools/certify/apple-reference.Dockerfile
container=$(docker run -d --rm --network none --platform linux/amd64 tongue-reference:local sleep infinity)
trap 'docker rm -f "$container" >/dev/null' EXIT
docker cp "$reference/reference" "$container:/reference"
TONGUE_REFERENCE_CONTAINER=$container bun tools/certify/check.ts \
  "$out/bundle" "$reference/capture" "$reference/reference" "$out/movies" "$build" apple
