# Tongue GPU render lab

**[Start with the complete handoff](HANDOFF.md)** · [51-film gallery](https://idea.backpine.com/files/5f505a65-9c6a-45ba-8787-45d4b10d82d8/content) · [Final native runbook](phase78/README.md) · [Architecture proposal](HANDOFF.md#proposed-product-structure-for-multiple-hardware-families)

The lab reached cold import, export and review without FFmpeg for the tested AMD corpus. The sections below document the earlier comparison pipeline and its original prerequisites. See [Phases 4 and 5](phase45/README.md) and [Phase 6](phase6/README.md) for the native reader and decoder.

[Phase 3 direct VAAPI encoder](phase3/README.md) adds native H.264 and HEVC submission on the AMD test machine.

[Native MP4 and audio experiment](av/README.md) covers 14 comparisons, including a stereo listening room and the Prism stress test.

[Compare the eight published videos](https://idea.backpine.com/files/be08997a-f462-476d-b410-d75b972cff94/content) · [Editable studios](https://tongue.dev/workspaces/qmrj86gzp5f6/folders/dvkfc22mc2at) · [MP4 links](results/urls.json) · [All 36 runs](results/runs.json)

This isolated experiment starts from tongue-core `efbba13` (0.1.0-rc.14). The private CLI, SDK and Rust GLES raster are copies under this directory. The film language, display list engine, CPU raster and installed dependencies come from the pinned checkout. No production package or workspace registration changes are required.

## Later studies

[WebM transparency and Orbit](alpha/README.md) covers transparent VP9 input, the independent alpha tests and four side-by-side comparisons. [AMD feature comparisons](https://idea.backpine.com/files/892c8442-b5aa-4209-8607-199fd256bca1/content) cover variable timing, GPU resizing, reverse playback, HEVC output and parallel workers. The measurements and limitations below describe the original four-film study.

## Results

Ryzen 7 7730U, integrated Radeon Graphics (Renoir), Mesa 25.2.8, FFmpeg 6.1.1, Linux, Bun 1.4.5. All films use 1920 × 1080, 30 fps, H.264 VAAPI constant QP 8, limited-range BT.709, 4:2:0 and stereo AAC at 48 kHz. The experiments explicitly choose the same high-quality codec and quantizer on all paths. Automatic encoder selection can choose HEVC on this machine.

| Studio | Current | Staged GPU | Resident | Current / resident | Mean SSIM | PSNR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Orbit · motion | 18.92 s | 5.24 s | 3.95 s | 4.79× | 0.999179 | 56.49 dB |
| Signal · stereo score | 2.00 s | 2.15 s | 1.52 s | 1.31× | 0.999915 | 64.58 dB |
| Camera · speech and captions | 4.81 s | 4.66 s | 2.03 s | 2.37× | 0.996068 | 52.78 dB |
| Mosaic · three videos | 6.99 s | 8.64 s | 3.60 s | 1.94× | 0.997864 | 55.05 dB |

Each time is the median SDK wall time for three serial renders after preparing media. A and B alternated order by round. The control ran in a separate batch. Downloading, CLI startup and publication are outside SDK time. Audio and final assembly are included. The machine was shared with other processes. Use these short-run measurements for comparison on this machine. [Summary](results/summary.json) includes process elapsed time, CPU time and per-run samples. GNU time's peak RSS in the raw logs is a single-process maximum, so it cannot measure total worker or GPU memory.

- **Current** uses the original CLI and eight native Rust CPU workers, raw I420 pipes and FFmpeg's VAAPI upload and encode path.
- **Staged GPU** uses the original CLI with one GPU worker and the existing raw-frame pipe. This control helps isolate how much improvement comes from moving the raster alone.
- **Resident** uses the experimental CLI with one GPU worker and one continuous hardware video stream. Segmentation, decoder lifetime, synchronization and encoder invocation also change. The primary speedups measure the complete pipeline change.

The gallery presents the saved preparation renders. They are separate from the timing runs. The baseline can split work at different keyframes between runs. All three measured resident outputs for each studio matched its published SHA-256, including when audited. [Quality](results/quality.json) measures the exact published files after decoding. Every pair matched in frame count, frame timestamps and decoded stereo PCM, including Orbit's silent track. None of the image comparisons were pixel-identical. The lowest per-frame SSIM across the published pairs was 0.995140. SSIM and PSNR measure agreement with A. Both paths use lossy compression.

## Frame ownership

1. The copied coordinator starts one worker and requires contiguous segments. Bun still evaluates the timeline, performs layout and hands display lists, static images and glyph data to GLES. The resident source gives the engine a header-sized identity token. A weak map associates that token with a request for an original video frame.
2. The worker owns a decoder per active image slot. FFmpeg demuxes compressed packets. Its format callback accepts only VAAPI. The device adapter verifies that EGL and VAAPI use the same DRM node. It exports hardware AVFrames with `AV_HWFRAME_MAP_DIRECT` as DRM PRIME descriptors and imports R8 and GR88 planes through EGL. No uncompressed video pixels are copied into the token.
3. GLES compute shaders unpack the NV12 planes and build mipmaps. Rust composites into the GPU texture. The output shader writes both planes of the encoder's hardware frame directly. The source and destination remain referenced until GL completes. Conservative `glFinish` barriers simplify ownership and currently limit overlap.
4. FFmpeg's libavcodec VAAPI H.264 encoder consumes the surface. Compressed packets, AAC, MP4 assembly, fast start and output verification use the CPU. Media preparation before rendering can generate CPU-side proxies. Downloading and testing the finished MP4s intentionally decodes them on the CPU.

The measured claim is **no application-level raw video frame readback during the audited render**. This integrated GPU shares physical memory with the CPU. Driver internals and private copies are outside the guard's visibility. The pipeline still needs CPU work.

## Build and render

Run from a separate checkout of the experiment branch. This machine uses x86-64-v3, Rust, Bun, Python 3, a C17 compiler, pkg-config, FFmpeg and ffprobe. Debian/Ubuntu development packages include libavcodec-dev, libavformat-dev, libavutil-dev, libdrm-dev, libepoxy-dev, libegl-dev, libgles-dev and libva-dev. The benchmark adds vainfo and GNU time. The gallery checks use curl, jq, Chrome and the repository's playwright-core.

```sh
# From the repository root
bun install --frozen-lockfile
bun scripts/build-rasters.ts --no-wasm
cd experiments/resident
bash build.sh
mkdir -p out
bun cli/src/bin.ts render films/mosaic/film.tsx --resident --qp 8 --out "$PWD/out/demo.mp4" --json
```

The first render acquires pinned media from Tongue. Studio code and asset hashes are in [films](films). The local snapshots omit the cut's prepared preview URLs so both CLIs prepare the same originals locally. This avoids a missing cached microphone WAV in the remote preview path. Mosaic uses the published Orbit and Signal A files as fixed inputs on both paths. Its studio received a subsequent type-only edit in 542d069. The tested content revisions are in [studios.json](benchmarks/studios.json). The score can be regenerated with `bun benchmarks/score.mjs .lab/score.s16` after creating .lab. The output is signed little-endian 16-bit stereo PCM at 48 kHz.

## Regression procedure

```sh
bunx tsc -p sdk
bunx tsc -p cli
bunx tsc -p films
bun ../../scripts/no-casts.ts sdk cli films tests benchmarks report
bash tests/smoke.sh
bun benchmarks/run.mjs .lab/prepare warm
bash tests/audit.sh
bun benchmarks/run.mjs .lab/trial
bun benchmarks/run.mjs .lab/trial staged
bun benchmarks/summarize.mjs .lab/trial
bun benchmarks/verify.mjs .lab/trial
```

Use fresh output directories per machine. Archive machine.json, runs.json, summary.json, quality.json and the audit directory's audit.json together. The runner asserts the exact backend, worker count, output dimensions, frame count and resident imports per studio. The current baseline requires capacity for eight workers. The runner keeps the last file per path and the metadata and hashes for all trials.

- **Clock fixture** generates 96 marker frames, a moving pattern, sync flashes and stereo clicks. Verification checks every decoded ID and PTS, packet ordering, duration, fast start, pattern quality and sample timing. The stored [clock report](results/clock.json) concerns output correctness alone. Clicks were two samples late on each channel. The smoke test also rejects the wrong device, invalid QPs and incompatible worker, raster or encoder choices.
- **Residency audit** uses an LD_PRELOAD guard against glReadPixels, glMapBufferRange, av_hwframe_transfer_data, vaGetImage and vaPutImage. The staged control must trip it. LIBVA_TRACE verifies that each derived-image probe is immediately destroyed and counts successful surface exports. [The audit](results/audit.json) counted 964 imported input surfaces and 964 output surfaces. Decoder lookahead may start extra pictures.
- **Compatibility** checks every frame timestamp, format, stream timing, PCM digest and FFmpeg SSIM and PSNR stats. The local regression thresholds are mean SSIM ≥ 0.99, minimum SSIM ≥ 0.97 and PSNR ≥ 40 dB. These guard this corpus only. Investigate individual bad frames and use the viewer's lowest-SSIM shortcut.

## Rebuild the published viewer

```sh
bash benchmarks/check-links.sh
bun benchmarks/verify.mjs out
bun report/build.mjs
bun report/test.mjs
bun report/test.mjs "$(jq -r .url results/publication.json)"
```

The link checker downloads the exact eight movies, checks HTTP range requests and compares SHA-256 digests. It preserves existing files. The self-contained HTML in out/index.html embeds the interface, posters and measurements and streams the full MP4s from Tongue. The publisher is a separate explicit step in report/publish.mjs. The report is specific to this run and hardware.

## Hardware and limits

Set `TONGUE_VAAPI_DEVICE` to the intended DRM render node. Select the matching EGL GPU through the Mesa environment on multi-GPU hosts. Verify it with the audit before comparing numbers. This backend needs headless GLES 3.2, EGL DMA-BUF import with modifiers, separately importable NV12 planes, VAAPI decode and H.264 encode. It fails if the devices disagree, the format changes, the PTS sequence is unsupported, or a direct map fails. Other GPUs and drivers remain unqualified.

The tested scope is opaque CFR SDR H.264 MP4 at original asset dimensions, even sizes and BT.709 limited range. The decoder accepts HEVC subject to the same checks, but HEVC was not exercised. Do not infer support for HDR, alpha video, variable frame rate, rotated sources, other color matrices, arbitrary transforms or feature parity across the full SDK. A different platform would need a new surface-sharing and codec adapter behind the worker boundary. Keep the current renderer available while expanding the corpus and testing other hardware.
