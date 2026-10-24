# server

The render server's container image: Bun, ffmpeg (x264, VAAPI, NVENC, Quick Sync) and the Mesa
GPU drivers, around the `tongue` CLI of the project mounted at `/work`. Usage is in the
[Dockerfile](Dockerfile)'s header.

```bash
docker build -t tongue-render server
cd apps/demo && docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/../..:/work" -w /work/apps/demo \
  --device /dev/dri --group-add "$(stat -c %g /dev/dri/renderD128)" tongue-render render src/film.tsx
```

(The demo lives in this monorepo, so the whole repository is mounted for its workspace links.)
