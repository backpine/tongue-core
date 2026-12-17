# Phase 3 · Direct AMD encoding

The experimental SDK accepts `TONGUE_DIRECT_VA=1` together with `TONGUE_NATIVE_AV=1` and `--resident`. This phase covers 1920 × 1080 at 30 fps, SDR BT.709 limited-range NV12, H.264 High or HEVC Main, one previous reference, 60-frame closed GOPs and constant QP. Validation used QP 8 for AVC and QP 6 for HEVC on this AMD Renoir machine. Unsupported output dimensions or frame rates fail explicitly. Keep both environment variables unset for the original behavior.

## What changed

The GPU renderer writes scaled luma and chroma directly into three reusable VA surfaces. Each is exported to GLES once through DMA-BUF. The new encoder opens its own DRM display, creates the encoding context, manages references and submits sequence, picture and slice parameters. The hardware supplies compressed data and the existing native MP4 writer assembles the movie. No application pixel readback is needed. Only coded output buffers are mapped. The driver can pad HEVC frames to 1088 lines. The encoder requests 1080 visible lines and the muxer handles any conformance window.

Video inputs still use FFmpeg libraries for demux and decode. Cold video import can invoke FFmpeg tools. The Phase 2 audio helpers and MP4 writer remain on CPU. External FFmpeg and FFprobe commands used to verify completed movies and build the HTML previews run separately from the renderer.

## Measurements

All 3,182 review frames across 14 cases decoded identically between Phase 2 and Phase 3. The AAC payloads and decoded stereo PCM also matched. The earlier current-pipeline movies were verified by their saved hashes. Every audible clip measured zero sample offset against those movies on the left and right channels in three sections. Orbit is a near-silent control. The lowest single-frame SSIM against the original pipeline was 0.993993.

Three paired runs per scene alternated encoder order with the same worker settings, one worker except four in Parallel. All repeated timed files matched the corresponding review file for each encoder. Summing scene medians yielded 43.51 seconds for Phase 2 and 43.71 seconds for Phase 3. The 0.48% difference does not establish a speed improvement. The older pipeline's 129.94 seconds comes from previous single runs with different worker settings. Timing excludes previews, audits and asset downloads.

The process audit blocked FFmpeg encoding calls and application readback APIs. The Phase 2 control failed on the encoder lookup. Direct encoding passed across 17 worker contexts. The separate traced talking-head run differed from its timed file on the first frame only. 182 YUV samples changed by up to 2 levels. The earlier traced Phase 2 frame exhibited the same variation. AAC remained identical. Full per-case results and file hashes are in results.

## Run

Use the parent lab and av/README.md prerequisites, including libva-dev headers extracted under .deps/usr/include, matching system libva.so.2 and libva-drm.so.2, and the same prepared source assets. Run from experiments/resident. The av step supplies the reference movies if they are absent. Use clean output directories for new timings. The scripts skip existing completed renders.

```sh
bash build.sh
bash av/build.sh
bash phase3/guard.sh
bun av/run.mjs a
bun phase3/run.mjs review
bun phase3/run.mjs second
bun phase3/run.mjs third
bash phase3/audit.sh
bun phase3/boundaries.mjs
cc -std=c17 -O3 -fPIC -I.deps -isystem .deps/usr/include $(pkg-config --cflags libavcodec libavformat libavutil epoxy libdrm) -c native/direct.c -o .lab/p3/direct.o
nm -u .lab/p3/direct.o | awk '{print $2}' > .lab/p3/symbols.txt
python3 phase3/audit.py
keys=$(bun -e 'import cases from "./av/cases.mjs";console.log(cases.map(x=>x.key).join(" "))')
python3 phase3/check.py $keys
bun phase3/page.mjs
bun phase3/test.mjs
```

The guard requires Linux with strace. The short-range checks cover nonzero start frames, 1 through 4 frames and a 61-frame render crossing an IDR, using both codecs. The verifier uses NumPy and SciPy. Browser tests use Playwright Core with Chrome. The single-file player is out/p3/phase-3.html. The package version, index.html, adds links to adjacent original C movies. The stored motion previews use one reduced-resolution H.264 strip to keep the three pictures on a common timeline. Audio is decoded from the original movies without loudness normalization.
