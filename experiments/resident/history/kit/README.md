# Tongue video compatibility kit

This is a runnable first set of tests and a design proposal. The kit has two independent paths. One runs FFmpeg's own decode → scale → encode graph. The other passes a film through Tongue's current SDK. Neither certifies an end-to-end resident Tongue pipeline. See [the design](DESIGN.md) for how to get there.

## Quick start

Use Linux with Bun, FFmpeg and ffprobe on PATH. The local runs used Bun 1.4.5 and FFmpeg 6.1.1. The prepared input files and reference pattern are included. Keep them identical across systems. From the extracted kit folder, recheck the supplied results or run a new campaign.

```bash
bun gate.mjs matrix.json results
bun gate.mjs sdk-matrix.json results
bash negative.sh
mkdir run
bun check.mjs cpu run/cpu
bun check.mjs vaapi run/amd /dev/dri/renderD128
bun gate.mjs matrix.json run
```

The hardware command requires access to an AMD or Intel VAAPI render node. The example matrix requires AMD. On a different host, copy the matrix and change its required IDs, route and PCI vendor. The driver must support the specific H.264 graph. An unexpected failure is useful evidence. Retain the logs. Test additional devices with these experimental routes.

```bash
bun check.mjs vaapi run/intel /dev/dri/renderD129
bun check.mjs qsv run/intel-qsv /dev/dri/renderD129
bun check.mjs cuda run/nvidia 0
```

Only the CPU and AMD VAAPI component routes were run here. Intel QSV and NVIDIA CUDA are candidate commands. CUDA needs a build with scale_cuda. The graph check looks for a hardware input format in FFmpeg's verbose log and rejects common transfers. FFmpeg log wording may change across versions. Driver-internal copies and the identity of an EGL context require further instrumentation.

Copy one fresh output directory per job under its manifest ID to a common results directory. Run the gate there. It checks the required set, fixture and validator hashes, selected route, output digest and the actual exported media with a local decoder. It rejects a missing result or a different DRM vendor when a vendor is required. Use trusted jobs and an isolated results directory per commit. The starter gate has no build authentication, scheduling, vendor profiler or performance qualification. Do not merge old results into a new campaign.

## Run through the Tongue SDK

Provide a locally installed tongue-core checkout with built rasters. These commands depend on the repository's render-bench child interface as of efbba13. Each command makes a temporary film project and a persistent result directory. The supplied output directories are examples. Use new directories for reruns.

```bash
repo=/path/to/tongue-core
export TONGUE_VAAPI_DEVICE=/dev/dri/renderD128
bun tongue.mjs "$repo" run/sdk-native native x264
bun tongue.mjs "$repo" run/sdk-wasm wasm x264
bun tongue.mjs "$repo" run/sdk-vaapi native vaapi-h264
bun tongue.mjs "$repo" run/sdk-gpu-x264 gpu x264
bun tongue.mjs "$repo" run/sdk-gpu-vaapi gpu vaapi-h264
bun gate.mjs sdk-matrix.json run
```

The fixture is 96 frames at 30 fps, H.264 with 640×384 input and 320×192 output. It includes a binary frame number, three flashes, a moving bar, color ramps and stereo clicks. Checks cover every frame's identity and presentation time, packet order, metadata, color, a simple faststart check, per-frame PSNR, audio sample count and click alignment within 48 samples at 48 kHz. The one-millisecond tolerance and 32 dB floor are provisional for this synthetic case. The component and SDK paths have different processing and scaling. Their PSNRs do not rank encoder quality. The five current SDK combinations passed, with the same decoded PCM hash. The SDK reports its named backends. It cannot yet prove which GPU ran all steps.

`negative.sh` requires a repeated frame, shifted soundtrack, missing audio, missing node and invalid device selection to be detected. `pool-control.sh /dev/dri/renderD128` records a small four-configuration diagnostic. Here the default decoder threading stopped at 79 frames on all three trials with and without 16 extra frames. Two threads finished all 96 frames in all six trials. The cause is unresolved. Tongue already uses two threads for its current software video decoder.

## Isolated texture lifetime experiment

The current GLES code leaves a texture object alive on each replacement of the same video image ID. The test observes the binding after each upload and queries GL after synchronization. It depends on that specific binding behavior. It samples driver memory by descriptor, which can refer to the same device client multiple times. Do not sum those rows.

```bash
bun texture-check.mjs "$repo"
```

The stock build on this machine exited 1 with 96 out of 96 observed textures still live in one idle slot. The included experimental patch releases an overwritten texture name. The helper builds temporary copies of two Rust crates on x86-64-v3 Linux with Rust, Git and EGL/GLES development libraries installed. Run these separately from the expected failure above.

```bash
patched=$(bash build-patch.sh "$repo")
export TONGUE_GPU_RASTER="$patched"
bun texture-check.mjs "$repo"
bun tongue.mjs "$repo" run/patched-gpu-vaapi gpu vaapi-h264
bun tongue.mjs "$repo" run/patched-gpu-x264 gpu x264
```

Here the patched build had one live texture at every sample. The two GPU clock exports were byte-identical to the corresponding unpatched files. This patch covers replacement of the image slot only. It does not establish bounded driver memory, tear down every GL resource or address ownership of future shared hardware surfaces. The experiment exits 1 for the observed all-live pattern, otherwise reports counts for review. A production check should assert an explicit live-resource budget.

For the optional 1080p check, prepare the repository's generated media using `bun tools/render-bench/bench.ts media` in the repository root. With the patched library selected, run the following from the kit folder.

```bash
bun walkthrough.mjs "$repo" run/walkthrough
```

The command copies the benchmark film without its caches, checks system memory and watches the subprocesses. It needs at least 12 GiB of available system memory and writes local files. It compares 96 frames in [1320,1416) with a single worker and lossless x264. The results here reached maximum I420 sample error 1, minimum full-frame PSNR 61.73 dB, and identical decoded audio. The run is a correctness sample. Ignore single-run timings for performance decisions. Read the small JSON reports and the other evidence under results/. The two larger walkthrough videos are omitted.

The archive also records nine samples from the project's demo parity tool before and after and a targeted run of 26 tests with the temporary patch. To reproduce the targeted checks from the project root with the demo assets prepared, use the following commands.

```bash
bun tools/demo-parity.ts
bun test packages/sdk/test/raster-parity.test.tsx packages/sdk/test/video-alpha.test.ts packages/sdk/test/video-frames.test.ts packages/sdk/test/encoders.test.ts
```

No complete hardware campaign or sustained stress run was performed. The design describes all additional qualification work. Sample reports use abbreviated temporary paths for portability.
