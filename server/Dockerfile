# A render server for Tongue films. The SDK brings its own rasters (the wasm one, plus native and
# GPU libraries for linux-x64 in @tongue-core/raster-linux-x64), so the image is only the runtime around
# them: Bun, Ubuntu's ffmpeg (libx264 plus every hardware encoder: VAAPI, NVENC, Quick Sync) and
# the Mesa drivers that give AMD and Intel GPUs VAAPI and headless EGL. No display server.
#
#   docker build -t tongue-render server
#   docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/work" tongue-render render src/film.tsx      # CPU only
#   docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/work" \
#     --device /dev/dri --group-add "$(stat -c %g /dev/dri/renderD128)" tongue-render render src/film.tsx   # AMD / Intel GPU
#   docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/work" \
#     --gpus all -e NVIDIA_DRIVER_CAPABILITIES=video,compute,utility tongue-render render src/film.tsx       # NVIDIA (NVENC)
#
# /work is a project with @tongue-core/cli installed (`bun install`). With no command it prints the
# CLI's help; `render` picks the fastest raster and encoder the container can use.
FROM oven/bun:1.3.14 AS bun

FROM ubuntu:24.04
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates ffmpeg \
      mesa-va-drivers intel-media-va-driver libgl1-mesa-dri libegl1 libegl-mesa0 libgles2 libgbm1 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx
# Any user can run it (--user maps to the project's owner); Bun needs a writable home.
ENV HOME=/tmp
WORKDIR /work
ENTRYPOINT ["bunx", "tongue"]
CMD ["--help"]
