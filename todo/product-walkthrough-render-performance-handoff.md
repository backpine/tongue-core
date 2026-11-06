# Product walkthrough render performance handoff

On November 6, 2026, TongueDev's locally built CLI rendered a 127.533-second studio
film using Tongue SDK 0.1.0-rc.6. The correct full-resolution export took
**1,563.327 seconds, or 26 minutes 3 seconds**, inside `renderVideo`. The complete
CLI run, including preparation, original-footage downloads, API calls, hashing,
and uploads, took **1,652.340 seconds, or 27 minutes 32 seconds**.

This is a reproducible workload for investigating substantially faster rendering.
Most of the picture consists of two existing video files, composed inside a scene
with animated framing and a backdrop. It is not a plain video concatenation or a
scene made mostly of generated text and shapes. This document records the setup
and observations; it does not establish which rendering stage is the bottleneck.

## Successful baseline

| Item | Value |
| --- | --- |
| Studio | Product walkthrough, `xj6wz4f10xey` |
| Saved version | `93vv8d4xz6qr` |
| Studio Git commit | `ccb895d144373e5cc687a1804335c5921374d52e` |
| SHA-256 of committed `dist/build.json` | `eaef1f186c25c5a037c663fbc35d2d3bcc0f5f1da0ec71d135ad09208f206fc6` |
| Successful render | `ka41zdpysggb` |
| Film length | 3,826 frames, 127.533333 seconds, about 2 minutes 7.5 seconds |
| Output | 1920 × 1080 at 30 fps, H.264 High profile in MP4 |
| SDK render time | 1,563.326999379 seconds |
| Whole CLI time | 1,652.339734798 seconds |
| Achieved average | About 2.447 rendered frames per second; about 12.26 times the film's duration |
| Time outside the SDK render measurement | About 89.013 seconds combined |
| Output size | 277,902,002 bytes, about 278 MB decimal |
| Output audio | AAC LC, 48 kHz, stereo; SDK default target of 320 kbit/s |
| Optional sidecar | Native voiceover transcript, 365 words, 16,486 bytes |
| CLI started | `2026-11-06T20:08:47.307Z` |
| CLI finished | `2026-11-06T20:36:19.646Z` |

The SDK measurement is its returned `VideoResult.seconds`. It includes the work
inside `renderVideo`: input checks, backend selection, rendering and encoding,
the ordinary soundtrack, joining, and output validation. It excludes the CLI's
earlier snapshot preparation and original downloads, and its later uploads. It
is not an isolated measurement of rasterization or encoding. `VideoResult.fps`
is rendering throughput; the film's actual frame rate remains 30 fps.

The whole CLI time was measured with `performance.now()` around the child CLI
process. Neither timing includes dependency installation, building the CLI,
earlier failed experiments, or playback verification after the run.

[Watch the verified final render](https://media.tongue.dev/accounts/52bg3j69fq7y/studios/xj6wz4f10xey/renders/ka41zdpysggb/video.mp4).

Its SHA-256 is
`9cca85be7bbf407fe59b0bb988ca70050a0facbcf3f9505eb5a947c6427caad1`.

## Workload and project source on this machine

The checked-out studio is at:

```text
/tmp/tongue-phase1-walkthrough/
```

It was still at the recorded Git commit when this handoff was written. Read its
`AGENTS.md` before changing the project. Its relevant files are:

| Path relative to the studio | Purpose |
| --- | --- |
| `film.tsx` | Full timeline: backdrop, walkthrough scene, and voiceover |
| `assets.ts` | Declares screen video, camera video, font, and microphone audio |
| `scenes/walkthrough.tsx` | Embeds both videos and animates their cards, positions, scale, and screen focus |
| `scenes/backdrop.tsx` | Animated gradient backdrop |
| `lib/moments.ts` | Timing of focus changes, zooms, and camera placement |
| `assets/transcript.json` | Original voiceover word timing |
| `dist/build.json`, `dist/film.json` | Committed build manifest and film document |
| `dist/scenes/` | Committed scene bundles |
| `dist/assets/` | Imported font, audio WAV, video metadata, posters, and preview segments |

The film has three tracks: `backdrop`, `main`, and `voice`. The two videos are
**`<video>` elements inside the walkthrough scene**, not separate top-level
`<Clip video={...}>` timeline clips. That distinction matters when following the
SDK's video-frame discovery and scene-evaluation paths.

Both videos run through the film. Initially, the camera is large beside a smaller
screen recording. The screen then expands, pans, and zooms into the parts being
discussed; the camera becomes a smaller overlay and can slide between corners.
Both cards have rounded clipping and shadows. The backdrop also changes over
time. Rendering therefore includes scene evaluation, layout, compositing, and
effects around the footage.

The original inputs come from cut `6dee5h1sj5v8` of recording `kfqjw52v1qtj`:

| Input | Dimensions | Frames and duration | File size |
| --- | --- | --- | --- |
| Screen | 3024 × 1964 | 3,826 at 30 fps; 127.533333 seconds | 40,652,762 bytes |
| Camera | 1920 × 1080 | 3,826 at 30 fps; 127.533333 seconds | 103,144,178 bytes |

Original screen:

```text
https://media.tongue.dev/accounts/52bg3j69fq7y/recordings/kfqjw52v1qtj/cuts/6dee5h1sj5v8/screen.mp4
```

Original camera:

```text
https://media.tongue.dev/accounts/52bg3j69fq7y/recordings/kfqjw52v1qtj/cuts/6dee5h1sj5v8/camera.mp4
```

Existing local copies are also available at:

```text
/tmp/claude-1000/-home-backpine-remote-projects-tongue-dev/a9279528-edf2-4da4-b811-a2835a3c8641/scratchpad/studio-walkthrough/media/screen.mp4
/tmp/claude-1000/-home-backpine-remote-projects-tongue-dev/a9279528-edf2-4da4-b811-a2835a3c8641/scratchpad/studio-walkthrough/media/camera.mp4
```

Those are temporary-machine paths, not durable project dependencies. The R2 URLs
allow the inputs to be recovered if the local copies disappear. The successful
CLI run downloaded from R2, and both downloaded files were checked against the
saved cut's SHA-256 values. It did not depend on those older local copies.

The build contains 1280-pixel-wide preview proxies, but the final render used the
original footage at the imported dimensions. A pair of full-size RGBA input
frames is 32,050,944 bytes, about 30.6 MiB. Across 3,826 frame pairs that represents
about 114.2 GiB of raw pixels before considering temporary copies or other work.
This is a size calculation, not a measured memory-traffic profile.

## Runtime and exact rendering parameters

The successful run used:

- Tongue SDK, engine, and project packages: npm release `0.1.0-rc.6`.
- Effect and `@effect/platform-bun`: `4.0.6`.
- Bun: `1.4.4`, executable
  `/tmp/tongue-bun-1.4.4/bun-linux-x64/bun`.
- FFmpeg and FFprobe: system executables under `/usr/bin`; FFmpeg
  `6.1.1-3ubuntu5`.
- Linux x86-64, AMD Ryzen 7 7730U with Radeon Graphics, 8 physical cores and
  16 logical CPUs, approximately 30 GiB RAM and 8 GiB swap.

The SDK options were equivalent to:

```ts
yield* renderVideo(film, {
  out: "<local-render-folder>/video.mp4",
  scale: 1,
  workers: 1,
  encoder: "x264",
  settings: { preset: "veryslow", crf: 1 },
  onStart,
  onProgress,
})
```

`raster` was left at the SDK's default `auto` and resolved to `native`. The
encoder was explicitly x264, so this successful baseline did not use hardware
video encoding. No `from` or `to` was supplied: the range was the entire film,
`[0, 3826)`. No custom segment size was supplied; SDK defaults were nominally
30–60 frames at this frame rate. Other encoder settings stayed at SDK defaults,
including two threads per encoder and a resolved GOP of 60 frames. The SDK feeds
YUV420 frames to FFmpeg and joins the resulting segments without re-encoding.

The CLI's `maximum` quality preset selects `veryslow` and CRF 1 for near-lossless
H.264 with normal playback compatibility. This is a deliberately expensive
quality setting, not the SDK's normal x264 default of `veryfast` and CRF 14. There
was no controlled comparison of those presets in this investigation.

There were **no sound processors, denoising, upscaling, or audio enhancement**.
The SDK rendered its normal soundtrack from the imported voiceover audio. The
transcript sidecar was derived from existing native voiceover timing metadata.
The successful run used no `--smol`, forced-GC preload, or custom worker wrapper.

## How TongueDev assembles and saves the render

TongueDev source is at `/home/backpine/remote-projects/tongue-dev`. The application
uses the published SDK from its workspace dependencies, not a patched copy of the
sibling TongueCore repository. No SDK source was changed for this render.

| TongueDev path | Responsibility |
| --- | --- |
| `apps/cli/src/commands/render.ts` | `render`, `renders`, flags, and output |
| `apps/cli/src/renders/render.ts` | Effect orchestration of preparation, SDK rendering, metrics, and saving |
| `apps/cli/src/renders/snapshot.ts` | Extracts the saved commit's build, checks its hash, opens it with the SDK |
| `apps/cli/src/renders/footage.ts` | Resolves original videos from local paths or HTTP URLs |
| `apps/cli/src/renders/quality.ts` | Maps `maximum` to the encoder settings above |
| `apps/cli/src/renders/requirements.ts` | Checks the supported Bun version before starting a new render |
| `apps/cli/src/renders/transcript.ts` | Places native narration words on the film's clock |
| `apps/cli/src/renders/save.ts` | Streams file hashes, declares outputs, uploads, and completes them |
| `apps/cli/src/uploads/file.ts` | Sends files through presigned PUT URLs |
| `packages/services/src/renders/` | Shared backend render lifecycle |
| `packages/db/src/queries/renders.ts` | Database operations and server-derived R2 paths |
| `apps/api/src/handlers/renders.ts` | Public API handlers |

The command finds the linked workspace and its saved version matching local
HEAD. It reads committed `dist/` files through Git into a scoped temporary
directory, rather than rebuilding the mutable working tree. It verifies the
recorded build hash and reads the build and film documents using schemas.

Original video inputs are separate from that build. By default, they resolve
from the workspace's declared source paths. Repeated `--source name=<path-or-url>`
flags override them by video asset name. HTTP originals are streamed into scoped
temporary files without forwarding the API bearer. The CLI then calls
`openFilm(snapshotDir, { sources })` and `checkVideoInputs(film)` before creating
the render record.

One public `renderVideo` call renders the complete studio. The CLI does not have
its own video frame decoder, rasterizer, encoder loop, or soundtrack mixer. SDK
callbacks report progress. After completion, the CLI writes `rendering.json`,
hashes the MP4 and optional transcript, obtains presigned uploads, sends the
files, completes each file, and marks the render ready. Uploads can be retried
with `render --resume <id>` without repeating the render.

New outputs are stored at
`accounts/<account>/studios/<studio>/renders/<render>/video.mp4` and, when present,
`transcript.json`. Saving and network activity occur outside the SDK render timer.

## Reproducing the CLI run

The CLI was built from the TongueDev repository root with:

```bash
cd /home/backpine/remote-projects/tongue-dev

/tmp/tongue-bun-1.4.4/bun-linux-x64/bun build apps/cli/src/main.ts \
  --target=bun --packages=external --outdir apps/cli/dist
```

The build keeps package dependencies external. It therefore runs against the
workspace's installed SDK and other packages; `dist/main.js` is not a standalone
executable with those dependencies embedded.

The built CLI is
`/home/backpine/remote-projects/tongue-dev/apps/cli/dist/main.js`. From the studio:

```bash
cd /tmp/tongue-phase1-walkthrough

/tmp/tongue-bun-1.4.4/bun-linux-x64/bun \
  /home/backpine/remote-projects/tongue-dev/apps/cli/dist/main.js render \
  --scale 1 \
  --quality maximum \
  --workers 1 \
  --source screen=https://media.tongue.dev/accounts/52bg3j69fq7y/recordings/kfqjw52v1qtj/cuts/6dee5h1sj5v8/screen.mp4 \
  --source camera=https://media.tongue.dev/accounts/52bg3j69fq7y/recordings/kfqjw52v1qtj/cuts/6dee5h1sj5v8/camera.mp4 \
  --json
```

This command requires a valid Tongue CLI sign-in or `TONGUE_TOKEN`, creates a new
render record, and uploads the output to production. The temporary test session
used for the recorded run has been revoked. No usable credentials are provided
in this handoff.

For SDK-only performance experiments, no API authentication or upload is needed.
Use the local original files above, or download the public originals into a
separate temporary folder. A local benchmark can open the unchanged committed
build with `openFilm("/tmp/tongue-phase1-walkthrough/dist", { sources })`, then call
`renderVideo` with the recorded options and a local `out` path. Run a benchmark
script from `tongue-dev/apps/cli` so its package imports resolve to the installed
SDK, and provide `TongueServices.layer` within an `Effect.scoped` program.

Opening `dist/` directly benchmarks the working-tree build, so first check that
it still matches the recorded commit. The production CLI instead reads Git
objects. A fresh clone will not include the originals: `media/` was ignored.
Do not substitute posters or preview segments for the full-quality baseline.
The existing build already includes the imported microphone WAV; rebuilding the
project from source would also require the original microphone audio input.

## Performance and reliability observations

The successful full run reported approximately 2–3 fps throughout. Spot checks
showed worker RSS in the hundreds of MiB, roughly 0.4–0.7 GiB, with total machine
memory use around 6 GiB. These were observations during the run, not recorded
peak-RSS measurements or a dedicated profiling trace. Other processes were
running on the machine; this was not an isolated benchmark host.

Earlier attempts used the machine's Bun 1.3.14 with four and then two workers.
Worker RSS grew into multiple GiB, the machine experienced heavy memory and swap
pressure, and those full-render attempts were cancelled. The CLI now requires
Bun 1.4.4 or newer for a new render and defaults to one worker. Those choices
reflect the successfully verified setup; they do not establish that one worker
is optimal or that every earlier Bun release has the same behavior.

Short local probes also tried `--smol`, periodic forced garbage collection, and
larger contiguous segments. Some probes completed; others failed or were stopped.
A Bun 1.4.4 partial-range probe reported all 300 frames and completed its segment
files, but the SDK call did not return and video decoder children remained alive.
The probe's process groups were terminated. Its exact shutdown cause was not
established. Do not interpret these attempts as successful full-film worker-count
or encoder comparisons, or assume a partial benchmark that reports all frames
has necessarily finished.

The old SDK rc.5 export with static screen and camera posters is also an invalid
performance baseline: it was not rendering the moving footage. The related
[poster fallback issue](video-rendering-silent-poster-fallback.md) provides context.

No stage-by-stage profile was collected. The 26-minute time does not by itself
show whether decoding, frame transport, scene evaluation, composition, shadows,
rasterization, encoding, or their interaction dominates. There is also no
successful controlled full-film comparison here for more workers, another
raster, a hardware encoder, or different quality settings.

## SDK and engine code to inspect

TongueCore source is at `/home/backpine/remote-projects/tongue-core`:

- `packages/sdk/src/project.ts`: opening builds and resolving explicit sources.
- `packages/sdk/src/render/pipeline.ts`: worker pool, segmentation, progress,
  soundtrack, final join, and SDK timing.
- `packages/sdk/src/render/protocol.ts`: segment planning and worker protocol.
- `packages/sdk/src/render/worker.ts`: per-worker frame loop and encoder writes.
- `packages/sdk/src/render/video-frames.ts`: FFmpeg decoding and frame cache.
- `packages/sdk/src/render/frame.ts`: video discovery, prefetch, and display-list
  construction, including videos found inside scenes.
- `packages/sdk/src/encode/encoders.ts`: encoder arguments and defaults.
- `packages/engine/src/evaluate/evaluate.ts`: scene markup evaluation.
- `packages/engine/src/render/compose.ts` and `renderer.ts`: composition and image
  uploads to the raster backend.
- `crates/raster/src/render.rs` and `image.rs`: native raster and image work.

The exact published package used by the CLI can be read through
`/home/backpine/remote-projects/tongue-dev/apps/cli/node_modules/@tongue-core/sdk`.
Its runtime entry points are under `dist/`; keep that distinction in mind when
editing the sibling source repository for experiments. Release integration notes
are at `tongue-dev/fyi/tongue-sdk-0.1.0-rc.6.md`.

## Artifacts and correctness checks

The local completed output directory is:

```text
/tmp/tongue-phase1-walkthrough/.tongue/renders/ka41zdpysggb/
  video.mp4
  transcript.json
  rendering.json
```

Additional run artifacts currently on this machine:

- `/tmp/rc6-walkthrough-result.json`: CLI output, file URLs, hashes, and metrics.
- `/tmp/rc6-walkthrough-timing.json`: start/end timestamps and elapsed timings.
- `/tmp/rc6-walkthrough-verification.json`: output probe, checksum, and browser
  playback verification.
- `/tmp/rc6-final-probe.json`: FFprobe frame-count and codec results.
- `/tmp/rc6-final-3s.png`, `5s.png`, `35s.png`, and `65s.png` with the same
  `rc6-final-` prefix: browser screenshots at those film times.
- `/tmp/rc6-render-walkthrough.ts`: the timing wrapper used around the built CLI.
  It references a deleted temporary credential file and needs fresh authentication
  before reuse.
- `/tmp/verify-rc6-render.ts`: post-render checks.
- `/tmp/rc6-worker-out.log` and `/tmp/rc6-worker-err.log`: mixed output from the
  exploratory partial probes, not a clean log of the successful full run.

The successful output was decoded with FFprobe and confirmed to contain exactly
3,826 video frames. Audio was present and non-silent. The uploaded object's bytes
were downloaded and hashed, matching the local declared SHA-256. Chrome played
the public R2 URL successfully. Camera pixels were compared at 3 and 5 seconds,
and screenshots at 3, 35, and 65 seconds showed the changing screen recording.

The CLI suite included a real SDK/FFmpeg regression test with two moving videos
inside a scene, checks for motion in both output regions, and rejection of missing
or corrupt original files. The completed checks included 110 CLI tests, 108 API
tests, 139 web tests, five render service/database tests, and type/no-cast checks.

Future performance comparisons need to preserve moving footage, readable screen
content, the intended composition, frame count, and audio synchronization. A
faster result that freezes either input is not equivalent to this baseline.
