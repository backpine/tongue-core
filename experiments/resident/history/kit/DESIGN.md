# Tongue • GPU video pipeline and compatibility plan

**Decision proposal for tongue-core, based on efbba13.** Keep FFmpeg for media I/O, hardware codec integration and packaging. Keep film markup, scene evaluation and Studio behavior stable. Add an opt-in Rust worker that owns a video frame from hardware decode through the last encoder reference. Qualify specific combinations of device, driver, inputs, operations and export settings. The current CPU implementation remains the reference and a supported product path.

## 1. Define the goal in terms we can measure

For supported video, decoded pixels and all intermediate and output video surfaces stay on the selected device. Compressed packets, display lists and synchronization messages can cross that boundary. Static artwork and glyph data may be uploaded as resources. Count those bytes separately. A GPU-to-GPU conversion into an encoder-compatible surface is acceptable and measurable. Claim direct sharing only when tracing confirms it. An integrated GPU can share physical RAM with the CPU and still incur costly copies or waits.

| Work | Placement | Success condition |
|---|---|---|
| Film evaluation, layout, time mapping and display lists | Existing TypeScript on CPU | Same asset/frame requests, scene order, transforms and times as Studio |
| Demux, seek, probing and packet I/O | FFmpeg on CPU | Select correct stream, handle reorder, preserve time bases |
| Video decode, sampling, effects, blending, color conversion and video encode | Selected hardware decoder, GPU shaders and hardware encoder | No decoded or rendered full video frame transported via the host in the measured path |
| Mixing, limiting, optional processors and AAC | Current CPU path | Same mixed PCM and timeline, pinned AAC output test |
| MP4 join, metadata, crop correction, faststart and checks | Current FFmpeg and ffprobe commands on CPU | Same stream contract, playable, seekable, in sync |
| Proxy generation | Later use the same video backend | Preserve keyframe cadence, segment bounds, packed alpha and browser seeks |
| Stills, posters, image import, contact sheets and unsupported video | Keep existing path initially | Explicitly supported readback for exported images. Report any mixed video path separately |

A GPU encoder alone is insufficient evidence. The existing GPU raster copies its mapped I420 result into a host array in `packages/sdk/src/raster/gpu.ts`. The worker then writes the array to FFmpeg stdin. Input video arrives via a CPU FIFO. The current GLES raster also imports YUV through the CPU image path and uploads every mip level in `crates/gpu-raster/src/render.rs`.

## 2. Architecture and ownership

```text
Bun coordinator                    CPU soundtrack worker
  film plan • frame requests           mix → WAV → AAC
  display lists • static uploads                     │
              │ bounded queue                        │
              ▼                                      │
  Rust worker on one physical device                 │
  ┌─────────────────────────────────────────────┐    │
  │ libavformat → compressed packets            │    │
  │ libavcodec → decoder surfaces               │    │
  │       ↓ import + wait on producer           │    │
  │ Tongue shaders → composite → NV12 surface   │    │
  │       ↓ fence + encoder reference           │    │
  │ libavcodec → H.264/HEVC packets → MP4 piece │    │
  └─────────────────────┬───────────────────────┘    │
                        └── ordered join + AAC ──────┘
                                   ↓
                             verify → publish
```

Start with one process, one device and one ordered output stream per job. A device scheduler budgets simultaneous jobs and encoder sessions. CPU workers can prepare lists in parallel, with a bounded reorder queue. Start multi-GPU by distributing independent films. Only later distribute a single film by contiguous, independently decodable ranges with the same bitstream configuration, timestamp policy and compatible headers. Use one soundtrack. Check exact coverage of [from,to) before joining. Never pass a live GPU pointer to another process.

**Suggested code boundaries**

- Keep `packages/sdk/src/render/pipeline.ts` responsible for range, budget, progress, cancellation, soundtrack and finalization. Introduce a versioned video backend selection in the worker job. Preserve the current worker for reference and fallback.
- Extend `packages/engine/src/render/renderer.ts` with a server-only resource binding path. Use existing display-list image IDs plus a side table of requested source frame, dimensions and surface token. Keep the current byte interface for browser and CPU users. Avoid inventing a placeholder image to satisfy a type. Preserve multiple simultaneous frames of the same asset, including requests discovered on a second pass. A missing frame must fail the export with asset, source time and output frame.
- Let a proposed `crates/media-worker` own libavcodec, libavformat, GPU contexts, imports, queues and leases. Use the versioned display-list ABI. Do not link server codecs into the browser WASM crate. Keep native dependencies behind a separately packaged server binary.
- In `crates/gpu-raster`, add texture import and a render-to-surface entry point beside the existing readback API. Match the reference's premultiplication, sampling, mip construction, blending, chroma siting, dither and limited-range BT.709 conversion. Start with SDR 8-bit NV12. Compare deinterleaved NV12 with reference I420. Treat P010, HDR and 4:4:4 as new output contracts later.

**Resource rules.** A frame lease carries device ID, format, visible and coded rectangles, color properties, plane strides, offsets and layout modifiers, source PTS and time base, generation, producer fence and lifetime references. Decode in packet order and select by presentation time using the same normalization as today's FFmpeg fps filter. Hold a source until all consumers finish. Retain encoder input until the encoder releases its reference. Do not use frame index modulo a fixed pool as proof that a surface is free. Derive pool capacity from decoder references, reorder depth, concurrent layers, encoder lookahead and headroom. Bound by bytes and queue depth. Apply backpressure, drain delayed frames, release fences and close pools on success, error, cancellation, seek and device loss. Fence reuse across seek generations.

## 3. Hardware adapters and a portable job

Give every adapter the same operations to enumerate, probe a requested graph, reserve memory, start, submit, drain, cancel, report and close. A probe must render real patterns through all boundaries, including shader writes into encoder surfaces. Record the first unsupported operation. Cache probe results by device, driver, library builds and graph signature.

| Profile | Proposed first path | Specific proof |
|---|---|---|
| Reference | Native Rust or WASM, software decode, x264 | Exact reference frames and sound |
| Linux AMD | VAAPI surfaces and existing GLES raster | Inspect DRM PRIME/DMA-BUF planes and modifiers, test EGL sampling, render targets and synchronization |
| Linux Intel | VAAPI first, QSV separately | Test actual VAAPI or derived QSV graph, including device identity and encoder access |
| Linux NVIDIA | NVDEC → CUDA frames → renderer interop → NVENC | Select matching CUDA and graphics devices, test imported memory, fences and actual format |
| Other platforms | Add a new adapter after the contract is stable | Require the same corpus, capability evidence and independent output checks |

[FFmpeg hardware contexts](https://ffmpeg.org/doxygen/trunk/hwcontext_8h.html) and [frame pools](https://ffmpeg.org/doxygen/trunk/structAVHWFramesContext.html) provide device-backed frames. The [DRM descriptor](https://ffmpeg.org/doxygen/trunk/structAVDRMFrameDescriptor.html) describes planes for EGL import. Successful sampling does not establish that a surface can be written or accepted by an encoder. Use a GPU-local conversion or blit if necessary. FFmpeg's [hardware mapping options](https://ffmpeg.org/ffmpeg-filters.html#hwmap) include a direct mode that fails if the mapping requires a copy. [NVIDIA's FFmpeg guide](https://docs.nvidia.com/video-technologies/video-codec-sdk/13.0/ffmpeg-with-nvidia-gpu/index.html) documents the NVIDIA codec path. Pin the actual FFmpeg version in CI and test each deployed build.

Use a device-independent job plus a machine-local mapping. This example is a proposed job in the production system.

```json
{
  "schema": 1,
  "case": "everything/walkthrough",
  "range": [1230, 1830],
  "fps": [30, 1],
  "size": [1920, 1080],
  "delivery": {"codec": "h264", "color": "bt709-tv", "depth": 8, "audio": "aac-48k-stereo"},
  "backend": {"profile": "linux-vaapi-gles", "device": "primary", "fallback": "deny"},
  "checks": ["timeline", "pixels", "audio", "container", "residency", "stability"]
}
```

Resolve the device alias on the machine to a stable PCI address or UUID. Match the graphics API device, decoder and encoder. The current `Context::headless` opens the default EGL display. Setting `TONGUE_VAAPI_DEVICE` alone cannot bind that context. Check for software renderers and different devices. Preserve the requested codec and quality tier across any product fallback. In certification, fail for missing hardware, driver errors, unexpected CPU transfers, skips or unknown routing. In production, preflight and report a permitted mixed path or restart from a clean boundary. Never silently publish a partial file.

## 4. Build in increments with an exit test for each

| Step | Change | Evidence required to advance |
|---|---|---|
| 0 • Reference | Freeze inputs, SDK request, clock pattern and deterministic native frames. Record effective backends. | Bad device, repeated frame, audio shift, missing track and missing machine deliberately fail. |
| 1 • Resource lifetime | Release replaced textures, then reuse storage. Give every GL object, FFmpeg ref and fence one owner with teardown while the context is current. | Live textures plateau at the budget, including across resize, seek, cancellation and repeated jobs. No output change for resource-only changes. |
| 2 • Hardware control | Run FFmpeg hardware decode → resize → H.264 without Tongue, then the current Tongue raster and encoder combinations with host buffers. | Prove each component independently. Test short and long inputs, pool exhaustion, framing and timing. Keep this as a diagnostic control. |
| 3 • Output bridge | Use a synthetic display list and resident GPU composite, render to an encoder-compatible surface, then use the existing audio and join. Software inputs are allowed in this step. | Correct pre-encode planes and delivered output. No final frame readback, stdin rawvideo, or host upload between compositor and encoder. |
| 4 • Input bridge | Hardware-decode a numbered clip. Sample the correct planes in a Tongue shader. Add a rounded mask, second video, then simultaneous frames from one file. | Correct source identities and timeline. No host pixel traffic on either video boundary. Test seek, reverse, freeze, VFR, alpha and missing resources individually. |
| 5 • Complete features | Run all benchmark sections and browser checks. Address color, quality, long-file and failure cases. Add proxy acceleration separately. | Every advertised combination passes its entire case list. Publish coverage gaps and test explicit fallback for all others. |
| 6 • Other devices and rollout | Add a second physical device using the same suite and versioned interface. Compare against the reference and previous release. | Begin opt-in. Allow auto-selection only for qualified profiles with measured end-to-end benefit. Retain a kill switch and rerun after driver changes. |

**First integrated milestone.** On a single AMD Linux node, run the 96-frame numbered clip through hardware decode, one Tongue overlay and hardware H.264 encode. Keep the marker regions unobscured. For this test add an independently verified moving marker in the lower portion so bypassing the compositor fails. Record frame IDs and surface lineage. Validate in a diagnostic pass with readbacks, then run the identical plan with diagnostics disabled and verify zero host pixel transfers. The starter kit establishes the controls for this milestone. It has no native surface bridge yet.

### Locating failures

Change one variable at a time. Keep software decoding and use lossless x264 for CPU vs GPU raster comparisons. Feed identical reference planes to each hardware encoder to isolate compression. Compare software vs hardware decode with a fixed downstream path. Finally compare the complete candidate against the reference. If a delivered file fails, find the first divergent boundary in the trace. A good codec score can hide a missing element, and a good picture can hide a late soundtrack.

## 5. Standard compatibility suite

Each fixture gets a stable ID and version, source file digests, exact output range, expected feature coverage, required operations, reference hashes or approved tolerances, and an expected result including error cases. Maintain a matrix from each display-list opcode, transition, blend mode, effect, video behavior and public export option to at least one fixture and one assertion. Reject changes adding features without mapping them. Run full regression on all declared profile/case pairs. Pairwise sampling is useful on pull requests, never as the sole release qualification.

| Group | Required coverage | Main assertions |
|---|---|---|
| Time | Frame counter, one-frame cuts, nonzero cuts, short tails, forced piece boundaries, 24/25/30/60 and supported fractional rates, long duration | Decode in presentation order, exact source and output IDs, compare timestamps as rational numbers. Monotonic per-stream DTS, account for B-frames. No unintended gap, repeat or omission. |
| Drawing | Text, variable fonts, paths, transforms, clipping, masks, blurs, shadows, noise, gradients, blends, morphs, motion blur and layers | Replay the same lists into both rasters. Compare RGBA, alpha and pre-encode planes per frame. Target glyph edges and mask borders with region-specific checks. |
| Media | H.264, HEVC, transparent VP8/VP9, multiple streams, VFR, long GOPs, reverse, freeze, speed changes, two timestamps of one file, remote/cache behavior | Compare actual source index and PTS, visible crop, alpha and color bars. Unsupported hardware decode takes an explicit documented path. Corrupt input fails with asset and frame. |
| Geometry and color | Landscape, portrait, 540-wide, 1080-high, 4K, non-block-aligned sizes, range conversion, padded strides and odd source sizes | Correct visible dimensions, aspect, crop signaling, channel order, BT.709 tags and pixel values. Verify AMD HEVC padding correction. Preserve current even output rounding. |
| Sound and delivery | Silence, stereo chirps, narration, overlapping sounds, limiter, trimming, processor chains, joins and long A/V drift | Exact mixed PCM on the pinned path. Compare decoded AAC after accounting for priming and padding. Check click times at start, middle, end and joins. Verify track layout, sync, faststart and seeking in supported players. |
| Ingest and Studio | Probes, WAV conversion, posters, alpha proxies, four-second chunks, range requests, cache eviction, scrubbing and playback | Reuse remote-media and UI benches. Check alpha packing, keyframes, segment boundaries, sample continuity, stream selection and no final poster substitution. |
| Robustness | Missing GPU, wrong GPU, unsupported codec, lost driver, out of memory, full disk, abort, late frame, repeated jobs and concurrent requests | Deterministic failure class, no silent fallback, partial output, deadlock, stale frame, leaked process, descriptor or unbounded allocation. Verify a successful next job. |

### Comparison rules

1. **Exact contract.** Film plan and resource traces, frame identities, clip timing, orientation, dimensions, sound mapping, and output profile must agree. Compare PTS at each presentation index in rational time to within half a destination tick. Check frame identities independently. Packet counts alone cannot detect a duplicated frame replacing another.
2. **Uncompressed reference.** Store a lossless I420 reference and selected RGBA captures from a fixed CPU build, plus PCM. Use exact hashes for WASM/native parity. Preserve the project's existing maximum absolute error of 12 code values for its GPU raster fixtures. This bound applies before lossy compression. Measure worst frame, per-plane tails, count over tolerance, difference images, temporal flicker and targeted regions. Reject a missing drawn element even if aggregate similarity passes.
3. **Delivered video.** Compare each decoded export to the same lossless reference by display index. Evaluate per-scene PSNR and SSIM, worst frame, bottom percentile, text regions, sync, file size and bitrate. Optionally add VMAF where available. Establish per-content and delivery-tier floors from repeated accepted outputs and human review of hard frames. Require a quality floor and a size budget together. The included marker pattern uses a provisional 32 dB minimum for its own synthetic data only. Do not use MP4 byte identity as a cross-vendor metric.
4. **Residency.** Log negotiated formats and devices at every edge, host map/readback/upload counts and bytes, GPU-local copies, fallbacks and waits. Include AV frame transfers, GLES readbacks, mapped-buffer accesses, pipe bytes and implicit filter insertion. Confirm with device traces on each supported stack. In a strict performance run require zero full-frame host transitions along the video path. Unknown telemetry is unverified. Diagnostic captures are separate.
5. **Negative controls.** Deliberately drop, repeat and swap frames, shift sound, corrupt color tags, flip a UV plane, disable a shader, induce fallback and remove a mandatory job. Each must trip the intended assertion. Test the checker independently of the renderer.

## 6. Running a regression across machines

**Package once.** Build a content-addressed release bundle with the candidate and previous release, test definitions, source assets, fonts, expected output contract, approved reference data and hashes. Generate assets once and distribute those bytes. Two FFmpeg builds can generate different inputs from the same recipe. Pin OS userspace, FFmpeg libraries and CLI, Bun, Rust build, shader sources and runner. Use the render container as a starting point, then record the host kernel and drivers separately. Pass only the selected devices. NVIDIA also needs graphics support for the selected graphics API.

**Schedule by capability.** A coordinator publishes an immutable campaign ID, manifest digest and required rows. Each machine pulls its jobs, verifies hashes, identifies devices, probes exact graph, reserves the GPU, and returns a signed or otherwise trusted run record with artifacts. A simple CI matrix of dedicated runners and an artifact store is enough. A disconnected host can execute the same bundle and return a directory. Avoid shared benchmarks while another task uses the same GPU.

**Compare centrally.** Use a pinned independent decoder and checker on every returned file. Keep two comparisons separate. Compare every machine to the same CPU output contract for correctness. Compare performance only to the previous release on the same physical machine, driver, power mode and settings. Rebaseline a driver upgrade by first rerunning the previous release. Never compare absolute FPS across unlike hardware as a regression test.

**Record per run.** Include suite, manifest, campaign, case, seed, Git SHA, build and media hashes, machine and PCI/UUID, device and driver, graphics renderer and library versions, FFmpeg config, selected graph, codec settings, worker count, pool sizes, fallback reasons, per-stage trace, timestamps, quality, size, wall and CPU time, queue depth, device busy time, memory, transfers, completion and artifacts. Store full outputs for failures and reference releases. Keep reports, timings, first and worst differing frames, diffs, logs and an exact rerun command on every failure.

**Schedule and decisions**

- Pull request — CPU unit and parity checks, marker fixture, negative controls and one mandatory GPU smoke test on changes to the video path.
- Nightly — each supported device, the full 2,234-frame film, alpha, VFR, range, remote-media, UI and failure suites. Exercise one and multiple sessions and alternate old/new builds.
- Release or driver change — every supported row, full end-to-end suite, repeated long-form jobs, cancel/recover, device loss and concurrency. Missing hardware is incomplete. Failed, missing or unverified required rows block qualification of that profile. Explicitly unsupported rows must pass their fallback or error test.
- Performance — warm once, alternate baseline and candidate for at least three pairs, preferably five. Measure cold setup separately, median throughput, tail frame times, CPU seconds, peak host plus device memory, memory after drain, energy where available and cost per finished minute. Reuse the existing slowdown ratio limit of 1.05 and memory ratio of 1.10 as initial regression budgets. Track driver allocations separately without double counting shared memory. Require stable post-warmup use and no leftovers. Treat high variance as inconclusive. Approve new defaults only when their benefit survives representative jobs at a matched quality tier.

## 7. Changes to existing tools for production

- `tools/render-bench/bench.ts` currently maps every encoder choice except vaapi-hevc to x264 in perf. Validate the complete enum and reject unknown names. Assert actual raster, physical device and encoder. Make `paired.ts` and `regression.ts` take explicit matrix rows in place of hard-coded native/x264 and worker counts.
- `packages/sdk/test/raster-parity.test.tsx` allows absent hardware and some initialization failures to return early. Keep optional local tests but make a required hardware runner fail unless it records every expected assertion. Extend `scripts/verify.ts` with a separate mandatory hardware campaign for qualified builds.
- Extend `tools/render-bench/watch.ts` with device-level counters, high-water marks per pool and post-teardown samples. Process RSS missed the driver allocation in the earlier GPU run documented in `docs/render-performance.md`. Record per-client allocation identity to avoid summing duplicate DRM file descriptors.
- Use `tools/render-bench/golden.ts`, `tools/demo-parity.ts`, `packages/sdk/test`, `tools/remote-media` and `tools/ui-bench` as the starting corpus. Require review and before/after material for intentional reference updates. Never regenerate the oracle from the candidate.
