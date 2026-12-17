# Native studios on AMD Renoir

This is a lab on `experiment/gpu-resident` in `experiments/resident`. The production project is unchanged. Use the published gallery in `results/publication.json` or open `tongue-studios.html` offline. The two master archives contain the original 1080p MP4 files, numbered in gallery order. Files 16, 32 and 44 use HEVC. The 540p gallery copies use H.264 and preserve each original stereo AAC track, including its start offset.

## What to watch

- 01–06 use a microphone take and captions, with the original transparent foreground in 01, 03 and 05. Each film has its own stereo score.
- 07–18 cover type animation, shapes, gradients and motion. 19–24 use simulated data. 25–30 show musical animations driven by the studio clock. 31–36 combine videos, switches, opacity, transparent WebM and transitions.
- 37–51 rerun the Phase 6 benchmarks. Film 37 is the near-silent control. Films 40 and 45 intentionally render the same mosaic with one and four workers. Film 46 is the transcript winding around the speaker. Film 51 reads a previously exported HEVC file.
- Play all uses the current collection and search results. Select a thumbnail for an individual film. With the video controls unfocused, the arrow keys step by one frame. The Render checks panel explains timing and the benchmark comparison.

## Scope

The run starts with a fresh project directory and a shared empty media cache. The raw inputs are eleven locally mirrored, hash-pinned objects, the local HEVC return clip, studio assets and soundtracks. The mirror serves only those eleven objects on loopback in a container with external networking disabled. Preparation is shared across studios in that run.

The Rust reader and GStreamer codec parsers feed the direct VA-API decoder. The GPU handles source video decoding, compositing, conversion and export. The editing preview path writes segmented AVC at 30 fps with an intra frame every 15 frames. For transparent WebM, the lower half of each editing frame stores the alpha channel. Only selected stills are read back for the QOI posters and WebP covers. CPU work includes timelines, text preparation, compressed packet parsing, still images, audio synthesis, mixing, AAC and MP4 packaging.

The native run uses the isolated build and runtime below. Legacy comparison code in the lab still contains FFmpeg paths. None are needed for the measured cold import, rendering or review copies. The scope starts at the supplied inputs and ends at the generated files. It excludes the original creation of source material and the viewer's browser codecs. This experiment covers the lab's progressive 8-bit SDR H.264, HEVC and VP9 alpha profiles on a 30 fps output grid. See the Phase 6 decoder restrictions. The preparation helper limits a source to 18,000 output ticks.

## Evidence

- `results/audit.json` records program launches, open counts, trace digests, preparation results, master and preview hashes, GPU frame counts, per-film timings and independently decoded AAC levels. The two timings start at renderer entry and command launch respectively. Both end before preview generation. These are single-run measurements with no FFmpeg comparison run.
- The 51 masters contain 10,290 frames. Fourteen benchmark masters match the Phase 6 references byte for byte. Film 46 matches the previously measured alternate in `phase6/results/variants.json`. Only frame zero differs from the reference, with a maximum difference of two levels across 182 YUV samples. All 15 benchmark AAC payload hashes match.
- `results/proxies.json` compares decoded midpoint samples from 12 prepared video variants to the corresponding source posters. The five transparent variants compare opacity. The other seven compare luma. The audit separately checks the timing, packet sizes and keyframes of all 28 segments.
- `results/offline.json` and `results/online.json` record browser playback, seeking, gallery controls, screen widths and byte checks. Individual render seconds describe the 1080p master.

## Reproduce locally

Use the GPU worktree, the Phase 6 native prerequisites, development headers for GBM and WebP, the native audio dependencies under .deps, Docker, Bun, strace and the AMD render node. The source bundle omits local caches, private video inputs and machine-specific builds. Supply the originals under `.lab/p45/media/originals` or set `ORIGINALS`. Supply the Phase 4/5 HEVC master as `films/loop/input.mp4`. Run from experiments/resident with fresh output and job directories. The script stops if a suite already exists.

```sh
set -eu
bash phase78/build.sh
bash phase78/runtime.sh
trap 'docker stop -t 1 "$(cat .lab/p78/cid)"' EXIT
bash phase78/run.sh
phase78/on 'bun phase78/check-proxies.mjs'
python3 phase78/verify.py
../../node_modules/.bin/tsc --noEmit -p sdk
../../node_modules/.bin/tsc --noEmit -p phase78
bun phase78/page.mjs
bun phase78/test.mjs
```

The networking and publication steps are separate from rendering. For an authorized publication, run `bun phase78/publish.mjs` to upload the verified viewing copies, then `bun phase78/page.mjs remote` and `bun phase78/publish.mjs page`. Run `bun phase78/test.mjs URL` with the returned link, then `python3 phase78/pack.py DESTINATION` to package the checked deliverables.
