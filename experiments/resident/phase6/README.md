# Phase 6 · Direct GPU decoding

Open index.html in a browser. The 15 MP4 files in the review archive are the original 1080p Phase 6 renders. The page embeds smaller AVC copies with the original stereo AAC. Select Show mask on One Coherent Thought, Iris, On air or Opacity to see the original WebM opacity track at the same playback position. These mask previews come from a separate extraction for review, with the same placement and end hold as the film.

## Scope and architecture

The experiment lives in experiments/resident on experiment/gpu-resident. Set TONGUE_DIRECT_DECODE=1 alongside TONGUE_NATIVE_INPUT=1, TONGUE_NATIVE_AV=1 and TONGUE_DIRECT_VA=1 for a resident render. The default path remains available with the new switch unset. The Phase 6 worker loads a separate vld.so. Its build checks linked libraries. The comparison worker loads media.so.

1. The Phase 4/5 reader indexes the original compressed samples. The decoder maintains a second ordering by presentation tick, chooses a picture at or before each request and starts reverse windows at a preceding keyframe. It queues up to three future display positions before waiting for a surface.
2. GStreamer codecparsers reads compressed syntax. Tongue handles access units, reference picture lists, picture order, reference marking, buffer submission and synchronization. No GStreamer playback pipeline is created. VP9 color and opacity use separate VA contexts with independent reference slots.
3. Tongue submits pictures through VAEntrypointVLD on the same DRM render node as GLES. The compositor imports the two NV12 planes through DMA-BUF, retains the textures for the life of a surface and waits for rendering to finish before reuse. The Phase 3 encoder sends compressed output to the native MP4 writer.
4. The CPU still parses files, coordinates GPU work, handles audio and writes MP4. First-time poster and editing proxy generation still uses the FFmpeg executable. External verification, test fixture creation and viewer conversion also use FFmpeg tools.

The tested hardware is AMD Renoir. The supported inputs here are progressive 8-bit 4:2:0 SDR from the lab. AVC accepts single-slice closed GOPs, short-term references, POC types 0 and 2 and flat scaling lists. HEVC covers the lab encoder's closed I/P sequence with one previous reference. VP9 accepts Profile 0 WebM with one visible frame per packet and matching transparent blocks. The lab reader's 256 MiB input limit still applies. Other input profiles, other GPUs and production integration are outside this comparison.

## Validation

The reference for each of the existing 14 scenes is its saved Phase 4/5 file. Portrait encodes to HEVC from H.264. The fifteenth scene, HEVC return, uses that HEVC movie as the input and the original microphone recording as the audio source. Its reference is a separate Phase 4/5 render. All 45 timed direct outputs matched the references exactly. Of 45 timed baseline renders, one produced the previously recorded alternate first frame in One Coherent Thought. The same alternate hash appeared in the Phase 6 diagnostic replay of that one shot. Decoding the two files showed 182 YUV samples differing by at most two levels on frame zero. All other frames and the AAC payload matched.

The three paired rounds alternated order for each scene with the original worker counts and encoder settings. Summing per-scene medians with prepared assets gave 43.77 s to 42.79 s for the original suite and 45.84 s to 44.83 s with HEVC return. The 12 cases with video input took 31.92 s to 30.96 s. This excludes preparation, tracing, external checks and previews. In results/renders.json, p denotes Phase 4/5 and n denotes Phase 6. Durations are seconds.

The guarded replay disables FFmpeg and FFprobe, intercepts libav input, codec, output and readback operations, checks process creation and library opens, and independently counts VA submissions and exports. The control must fail when the prior decoder requests an FFmpeg hardware device. A file hash comparison is supplemented by MPEG packet and AAC checks, test decodes, short ranges and invalid input tests. The checks directory of the movie archive contains the JSON reports.

## Reproduction

Use the prerequisites from the parent lab, av, phase3 and phase45, plus the GStreamer codecparsers development package and runtime. Use the prepared Phase 4/5 originals, the existing external packet oracle and a matching AMD render device. Run the following from experiments/resident in the isolated GPU environment. The source archive omits private source media and caches. Use fresh Phase 6 output directories for new timing measurements. The runner reuses completed timed cases.

```sh
set -eu
export TONGUE_MEDIA_CACHE="$PWD/.lab/p45/media"
mkdir -p .lab/p6 phase6/results
bash build.sh
bash av/build.sh
bash phase6/guard.sh
cp out/p45/hevc-n.mp4 films/loop/input.mp4
bun phase6/run.mjs prep loop
for round in review second third; do bun phase6/run.mjs "$round"; done
bash phase6/audit.sh
python3 -B phase6/verify.py
python3 -B phase6/verify.py audit
bun phase6/boundaries.mjs
bun phase6/alpha-reject.mjs
bash phase6/preview.sh
python3 -B phase6/preview_check.py
bun phase6/page.mjs
bun phase6/test.mjs
python3 -B phase6/pack.py
```

The browser test uses Chrome and Playwright. The separate publication script uploads the self-contained page to the Phase 6 study on idea.backpine.com and reuses an existing exact file hash.
