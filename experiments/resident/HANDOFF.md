# Tongue native GPU renderer handoff

**Branch** `experiment/gpu-resident` · **Base** `efbba136dd992d1728cdcaa4da373821f4a8149a` · **Checkpoint** December 14, 2026

[Watch the 51 films](https://idea.backpine.com/files/5f505a65-9c6a-45ba-8787-45d4b10d82d8/content) · [Watch the wraparound transcript directly](https://idea.backpine.com/files/5f505a65-9c6a-45ba-8787-45d4b10d82d8/content#flight) · [Open the final audit](phase78/results/audit.json) · [Recreate the lab](#recreate-the-lab)

## Where we stopped

We took one Linux AMD system from the shipping Tongue render pipeline through an opt-in GPU path to a cold run without FFmpeg executables or FFmpeg libraries. The last run started with pinned source media and an empty shared preparation cache. It produced posters, segmented editing videos, 51 finished 1080p MP4s, 51 smaller viewing copies and still covers. We tested the online and offline players. Everything lives under `experiments/resident`. The original SDK, CLI, Studio and production renderer are unchanged.

The important boundary is **these sources, these operations, this render node and this driver**. This is a working experiment. It has no automatic rollout, production compatibility decision or support guarantee for arbitrary files. Earlier comparison code still uses FFmpeg. The final run demonstrated that the selected path can operate with those tools and libraries absent.

If you have five minutes, play films 03, 28, 32, 36, 46 and 51. Then read the final-run numbers below, check the known differences, and follow the recreation instructions. A new session should start by reading this file on the experiment branch. Keep new development in a separate worktree.

### Final run at a glance

| Measurement | Recorded value |
| --- | --- |
| Environment | Ryzen 7 7730U, integrated Radeon Graphics, Renoir, Linux x86-64, Mesa radeonsi 25.2.8, Bun 1.4.5 |
| Device | `/dev/dri/renderD128`, PCI 1002:15e7 on this host |
| Films | 36 new studios in six families and 15 regression renders |
| Output | 1920 × 1080 at 30 fps, 48 H.264 and 3 HEVC masters, 48 kHz stereo AAC |
| Duration | 10,290 frames, 343 seconds of program material |
| Time | 146.84 seconds inside the renderer, 190.40 seconds summed over the export commands |
| Throughput | About 1.8× real time including command startup and preparation incurred by those commands |
| Preparation | 11 pinned remote objects, one local HEVC reimport, local studio resources and generated soundtracks |
| Video artifacts | 12 prepared video variants, including five with opacity, split into 28 editing segments |
| Gallery | 960 × 540 H.264 previews with the original AAC packets, timing and priming edit |
| Audio check | 16,213 AAC packets decoded independently with FDK AAC |
| Direct benchmark comparison | 14 of 15 masters matched Phase 6 byte for byte, all 15 AAC payload hashes matched |
| Repetition | Two cold passes, 50 unchanged master hashes matched, 51 audio hashes matched, all 12 prepared variants matched |
| Browser checks | 51 of 51 file hashes matched on the live site and offline, with playback, seeking, filters, playlist, frame stepping and narrow and wide layout checks |

Times exclude making the studio source files, downloading originals for the mirror, building the environment, review conversion, verification and publication. Preparation was shared within each run. The two runs started separately with empty caches. Frames already on disk in a prepared cache would measure a different workload. **1.8× real time is throughput.** Measuring a speedup over the production version would require timing that version on the same 51 films under the same conditions.

The sole deliberate change between the last two passes was a wider title panel on Double exposure to cover lettering from the underlying dial. Its video hash changed as expected. See [repeat evidence](phase78/results/repeat.json), [editing copy checks](phase78/results/proxies.json), [online checks](phase78/results/online.json) and [offline checks](phase78/results/offline.json).

## Why this experiment exists

The original pipeline mixed several costs. Tongue evaluated the film, rendered individual pictures, transferred raw frames between parts of the pipeline, prepared and decoded assets, encoded pieces, mixed audio, joined the file and inspected it. Several jobs could invoke FFmpeg, and a process could also link FFmpeg libraries without spawning the executable. A single invocation count could never tell us where the time went.

We wanted to preserve the film API and Studio timing while removing avoidable movement of full-sized pixel buffers. Later we also wanted to find out whether **every stage exercised by the lab** could work independently of FFmpeg. Those questions led to different benchmarks. The early comparisons establish where we gained speed. The later ones establish which dependencies we could remove without changing the pictures or timing.

### Early tests and dead ends

- [Encoder study](history/study/README.md). An in-process libavcodec experiment kept x264 and the rest of the pipeline. Four paired samples per scene saved about 5.4% on graphics and 1.6% on the two-video walkthrough. Scheduling changed piece boundaries in some pairs. All eight audio comparisons matched. Removing a subprocess alone had a modest effect.
- [Compatibility kit](history/kit/README.md) and [original design notes](history/kit/DESIGN.md). The clock pattern, stereo clicks, CPU and VAAPI checks, SDK matrix and negative controls gave us a way to catch dropped or repeated frames, a shifted soundtrack, missing audio, a missing device or a mistaken route. An SDK reporting a GPU backend did not establish where every video surface lived.
- In the early decoder pool diagnostic, default threading stopped at frame 79 of 96 with and without extra surfaces. Two threads completed all six trials. We recorded the observation. We never established the root cause. The final direct decoder uses its own scheduling.
- Replacing the image in one GL slot originally left the old texture alive. After 96 updates there were 96 live texture names. Explicitly deleting the previous texture brought the count down to one. The [original patch](history/kit/release-replaced-texture.patch), [before](history/kit/results/textures.json) and [after](history/kit/results/textures-patched.json) are preserved. The lab contains the fix in its private raster. The production raster was left alone.
- The kit's 96-frame walkthrough correctness sample had maximum I420 error one level and matching decoded audio. It was too small to establish sustained performance. The archives under `history/` describe earlier designs and deliberately retain their original comparison tools.

### The first resident renderer

We copied the CLI, SDK and Rust GLES raster into this folder. The private copies use the checkout's existing film language, engine and dependencies. The coordinator requests a source frame by time and passes an identity token through the normal display list. The worker associates that token with a GPU texture. That lets the display list represent the requested video image without carrying a frame-sized CPU buffer.

In the first prototype FFmpeg still provided compressed media handling and VAAPI integration. The worker imported hardware surfaces through DRM PRIME and EGL, unpacked NV12, built mipmaps, composited on the GPU, and wrote an encoder surface directly. Decode and encode needed to use the same device. The worker retained surfaces until the GL work had finished. The original audit checked the application boundary. An integrated GPU shares RAM with the CPU, and a trace cannot rule out driver-internal copies.

The [first four-film study](README.md#results) used three runs per path and median SDK time with prepared inputs. The reference had eight CPU raster workers. The staged GPU control used one GPU worker and the old frame pipe. The resident path had one GPU worker and a continuous hardware stream. The codec and quantizer were matched.

| Film | Shipping path | Staged GPU | Resident GPU | Shipping time / resident time |
| --- | ---: | ---: | ---: | ---: |
| Orbit, motion graphics | 18.92 s | 5.24 s | 3.95 s | 4.79× |
| Signal, stereo and beat markers | 2.00 s | 2.15 s | 1.52 s | 1.31× |
| Camera, speech and captions | 4.81 s | 4.66 s | 2.03 s | 2.37× |
| Mosaic, three video sources | 6.99 s | 8.64 s | 3.60 s | 1.94× |

Mosaic actually slowed down with the intermediate GPU approach. Keeping decoded and rendered surfaces on the device, reusing decoders and avoiding the full-frame pipe mattered. Several scheduling choices changed together, so assigning the whole gain to one shader or one process would be misleading. The four published pairs had identical decoded stereo PCM and matching frame times. The lowest per-frame SSIM was 0.995140. Lossy pictures differed.

### Expanding the coverage

The [feature campaign](features/results/summary.json) added source time mapping, downscaling at import, reverse playback, HEVC export and multiple worker ranges. These are three-run medians. The reference used one worker on Cadence and eight elsewhere. Resident used one worker except four in Parallel.

| Study | Reference | Resident | What the case exercises |
| --- | ---: | ---: | --- |
| Cadence | 4.73 s | 1.43 s | A dial switching among 10, 15 and 30 fps |
| Detail | 2.55 s | 1.95 s | 1080p imported at 960 × 540 and enlarged through a lens |
| Rewind | 4.41 s | 2.77 s | Reverse video with sound continuing forward |
| Portrait | 4.77 s | 2.35 s | HEVC output, skin tones, hair and timed words |
| Parallel | 6.77 s | 5.42 s | Four contiguous ranges joined at two-second boundaries |

Presentation time is the source of truth. The variable-rate fixture has 190 coded pictures over 240 presentation ticks. Packet count alone gives the wrong duration. Seeking, pre-roll and holding the last valid frame matter. Scaling uses the luma and chroma planes at their own resolutions. The independent [marker tests](features/results/markers.json) also cover sparse requests, mixed operations, short ranges and single-frame output. Extra workers multiply contexts and surfaces. One worker was often effective on this integrated device.

### Transparent WebM and the transcript

There are two studios called Orbit in the history. The key `orbit` means the original rotating graphics with a near-silent control track. The key `flight` means the snapshot of the talking-head studio **One Coherent Thought**, revision `5e7499f`. Its transcript starts in front of the speaker, moves around his shoulder and passes behind him. The camera and isolated foreground each have 244 frames. The 294-frame film holds their last picture for 50 frames while captions continue. Check the cut to black at 2.8 seconds and the edges during the hold.

The WebM track contains the VP9 color picture and a separate BlockAdditional payload with ID 1 for opacity. The worker decodes them in independent hardware contexts with their own reference slots, pairs their timestamps and keeps them together through seeks, reuse, reverse windows and eviction. The auxiliary luma is full-range opacity. We match premultiplication rounding before generating mipmaps. The final MP4 shows the composite. A transparent input and an exported movie with an alpha channel are separate capabilities. The human cutout already existed when rendering began.

[Six alternating runs per path](alpha/README.md) produced the following medians.

| Film | Current | Resident | Speedup |
| --- | ---: | ---: | ---: |
| One Coherent Thought | 9.15 s | 5.20 s | 1.76× |
| Iris | 4.07 s | 2.60 s | 1.57× |
| Opacity | 2.93 s | 2.31 s | 1.27× |
| On air | 4.71 s | 2.58 s | 1.83× |

The four comparison pairs agreed on all 834 timestamps and decoded audio. The guard observed 2,846 direct exports and no application raw video frame transfer during the audited renders. Independent tests compared 11,648 patch means across 364 frames on black and white. The largest absolute luma error was 0.318 code levels. Missing masks and unsupported VP8 fail explicitly. See [markers](alpha/results/markers.json) and [rejection evidence](phase6/results/rejections.json).

## Removing the FFmpeg dependencies one at a time

A phase could pass even while another part of the system still needed FFmpeg. This table describes the dependency that each phase replaced. The history folders preserve the older methods so a future contributor can run a controlled comparison.

| Phase | Responsibility moved into the native path | Remaining dependency at that point |
| --- | --- | --- |
| 1 | Ordered video pieces and MP4 assembly | Audio, input inspection, video I/O, preparation and independent checks |
| 2 | Audio decode, resampling, mixing and AAC output | Video codec libraries, probing, demux, cold preparation and independent checks |
| 3 | Direct VAAPI hardware encoding | Input inspection, demux, decode and cold preparation |
| 4 | Native stream metadata and timing | Packet extraction, decode and cold preparation |
| 5 | MP4 and WebM packet indexing and demux | Video decode and cold preparation |
| 6 | Direct VAAPI hardware decode | Cold poster and editing-copy preparation, plus the old review pipeline |
| 7 | Native cold import, posters and segmented editing copies | Historical review and validation tooling |
| 8 | Native viewing copies, verification and combined studio campaign | None in the isolated suite from supplied originals to finished files |

### Phases 1 and 2 · MP4 and audio

[Implementation and results](av/README.md) · [MP4 writer](sdk/src/render/mp4.ts) · [Audio helper](av/audio.c) · [Concurrent coordinator](sdk/src/render/pipeline.ts)

The worker writes a packet spool with length, key flag and Annex B payload. The TypeScript writer orders worker pieces, emits AVC or HEVC configuration, builds sample tables, carries BT.709 metadata, handles crop, writes fast-start MP4 and accounts for AAC priming. The hardware encoder can allocate 1088 rows for a 1080-line HEVC picture. A player must see 1080. Rejecting unexpected frame counts and configuration changes helped catch assembly problems.

The CPU side uses libsndfile for WAV and FLAC, libsoxr for resampling, Tongue mixing at 48 kHz, and FDK AAC for stereo access units. The writer uses the encoder's reported delay, 2,048 samples here. Prism includes a 44.1 kHz source, mallets, hard left and right events, bass and echoes. We checked the start, middle and end of each channel. Across 13 audible examples the measured offsets were zero and the RMS differences from the earlier pipeline were below 0.053 dB. Orbit is a near-silent control. Different AAC encoders can produce different bytes at the same timing and level.

The 14-case comparison rendered 3,182 frames per path. Single-run SDK totals were 129.94 s for the shipping path and 45.42 s for the resident path. Excluding Prism gave 73.96 s and 35.16 s. The median per-case speedup was 1.78×. Prism was unusually expensive on the CPU path, so do not generalize its gain to all projects.

Prism also exposed a second texture problem. Exact-size pooling retained too many changing layer sizes and the first attempt exhausted memory. The private raster now discards old unused framebuffers and textures as the pool crosses 48 entries or an estimated 192 MiB per worker. Live layers and driver allocations sit outside that estimate. Track peak memory under concurrency before choosing a worker count.

### Phase 3 · Direct encode

[Implementation and measurements](phase3/README.md) · [VA encoder](native/direct.c) · [Sequence metadata](native/sequence.h)

Three reusable hardware surfaces receive GPU-written luma and chroma. The encoder owns the VA device, context, sequence, picture and slice parameters, one previous reference and a closed GOP every 60 frames for masters. The CPU maps coded buffers. Validation covered H.264 High at QP 8 and HEVC Main at QP 6 on this device. The newer studio campaign uses QP 13 for its 36 new films.

All 3,182 decoded review frames matched the preceding phase. AAC payloads and decoded stereo PCM matched. The sums of per-case medians were 43.51 s before and 43.71 s after. Removing the library encoder dependency was the useful result here. The guard blocked the previous encoder and passed the new path across 17 worker contexts.

### Phases 4 and 5 · Native inspection and demux

[Implementation and evidence](phase45/README.md) · [Rust reader](phase45/reader/src) · [Malformed input cases](phase45/results/rejected.json)

One index feeds both the standalone inspector and the resident decoder. The reader handles lab MP4 sample tables, composition offsets, simple edits, sync points, AVC and HEVC configuration and optional AAC. WebM indexing handles finite, unlaced VP9 with a default period and separate alpha blocks. FLAC STREAMINFO and PCM16 WAV probing support the audio cases. The WebM reader indexes video only.

Source checks included 1,943 video packets across nine originals, 784 opacity payloads and 752 embedded AAC packets. We compared timestamps, key flags, payload hashes and codec configuration with independent evidence. All 14 movies matched their Phase 3 hashes over three paired rounds. Sums of medians were 43.63 s and 43.64 s. On an empty video cache the trace still showed 20 FFmpeg invocations for poster and editing copy generation. Passing the prepared replay was only one part of the goal.

### Phase 6 · Direct decode

[Architecture](phase6/README.md) · [Codec-specific VA submissions](phase6/native) · [Range checks](phase6/results/boundaries.json) · [Replay audit](phase6/results/audit.json)

This phase required the most codec-specific work. GStreamer codecparsers reads syntax. Tongue builds reference lists, tracks picture order and reference marking, submits bitstreams through VAEntrypointVLD and manages synchronization. No GStreamer playback graph runs. The Rust index supports separate decode and display orders. Seeking starts from a suitable keyframe. The decoder can queue up to three future display positions before waiting.

The decoder exports the NV12 planes through DMA-BUF on the same render device as GLES. Textures remain attached to their surfaces until rendering finishes. A premature recycle can corrupt a later frame, especially when display order differs from decode order. Treat lifetime, fences, seeks and alpha pairing as one problem when modifying this worker.

We added HEVC return to exercise our own encoder's output as a new input. The 15-film paired campaign gave 45.84 s before and 44.83 s after, summing per-film medians. All 45 timed direct exports matched their reference files. Guards exercised a failing older control, process creation, library opens, readback APIs and VA calls. Tests also covered 10 short encoder cases, six ranges, incorrect device and size, missing opacity and VP8 rejection.

**Known frame-zero difference.** One Coherent Thought has produced two file hashes across earlier phases and guarded runs. Decoding the two variants showed 182 differing YUV samples on frame zero, with a maximum change of two code levels. Every other decoded frame and the AAC payload matched. The two cold gallery runs reproduced the previously observed alternate. The [variant record](phase6/results/variants.json) identifies that exact hash. No other hash mismatch receives the exception. The root cause is open.

### Phases 7 and 8 · Start cold and verify the result

[Runbook](phase78/README.md) · [Cold import](sdk/src/import/native-prep.ts) · [GPU preparation](phase78/native/prepare.c) · [Runtime](phase78/runtime.sh) · [Final trace summary](phase78/results/audit.json)

1. Stage the original immutable inputs outside the timed run. The loopback server verifies SHA-256 before serving them to the container. The GPU device is passed through explicitly. The project tree is read-only apart from the lab job, output and results mounts. External networking is disabled.
2. Build only the native path. Copy the selected tools, VA and graphics drivers and their runtime dependencies. Point the FFmpeg and FFprobe settings at unavailable paths. Use native cache recipe keys and start with empty projects and media cache. Keep distinct batch directories when comparing cold and warm performance.
3. Generate the video poster at the midpoint and AVC editing segments on the 30 Hz timeline. Editing copies use a 15-frame key interval, up to 120 frames per segment and aligned widths. The bottom half stores opacity in grayscale for transparent inputs. The source picture and opacity remain separate in the master render path.
4. Render the original 15 cases and generate and render 36 independent studios from source templates and scores. Check frame count, per-worker output counts and all hashes. Reopen every master with the native reader and decoder. Generate 540p viewing copies, copy the actual AAC units and their priming data, and export a WebP still from each film.
5. Verify both picture and sound. Inspect packet duration and order, dimensions, codec, keyframes, AAC sample rate, channels and edit timing. Independently decode the AAC packets. Check picture variation and seeking in the browser. Verify the downloaded bytes for every live clip against the local SHA-256.
6. Trace the base, generated and review processes. The traced launches were Bun, the native inspector, the audio helper and the GPU preparation helper. The [runtime inventory](phase78/results/runtime.txt) and process/file-open checks showed no FFmpeg commands or linked FFmpeg media libraries in the isolated execution.

Decoding the editing copies at their poster times gave a worst mean opacity error of 1.2644 levels out of 255 across five transparent variants. This samples one time per variant. Timing, packet and keyframe checks cover every segment. Exporting a still deliberately reads one picture back. That is separate from moving a stream of raw video frames through the host.

A shutdown crash during preparation led us to keep Mesa's VA driver loaded through GBM teardown. The helper is tied to the AMD Linux stack and its driver layout. The first Three acts sequence also ran 216 frames against a 180-frame score because our assumed transition overlap was wrong. Three two-second source clips now produce the intended six seconds. The piano cue logic uses the same skipped-note pattern as the score. Visual review caught the partially covered dial title in Double exposure.

## What to keep on the CPU

Keep the timeline, layout, file parsing, compressed packet management, audio and MP4 packaging on the CPU for this workload. Use the video engines and GLES for decode, texture sampling, scaling, effects, compositing, conversion and encode. Reducing copies and waits between stages was more valuable than moving every operation to the GPU.

The coordinator starts audio alongside the drawing workers. In the final 51 profiles, **the combined wait for the soundtrack after drawing was 0.00315 s**. Mixing and encoding also ran concurrently with the video workers. This number only measures the extra time at the end. The combined join phase was **1.661 s**. It includes final ordering, packaging and associated bookkeeping. Against 190.40 s of export commands, even eliminating both measured waits would save less than 1% if the other work stayed unchanged. Measure again on long films, heavily processed audio and concurrent jobs before revisiting this decision.

[Per-film timings and surface counters](phase78/results/timing.json) preserve the command time, coordinator wall time, post-draw audio wait, join, stage counters and surface activity. Stage counters can overlap across workers. Use wall time to compare end-to-end runs.

## Viewing and navigating the evidence

| Study | Review and evidence |
| --- | --- |
| Early four-studio pipeline | [Matched comparisons](https://idea.backpine.com/files/be08997a-f462-476d-b410-d75b972cff94/content) · [Timing](results/summary.json) · [Quality](results/quality.json) |
| Variable time, resizing, reverse, HEVC, parallel | [Comparisons](https://idea.backpine.com/files/892c8442-b5aa-4209-8607-199fd256bca1/content) · [Surface audit](features/results/audit.json) |
| Transparent WebM | [Comparisons](https://idea.backpine.com/files/f0011efa-e15b-49c2-a032-79ba388499a2/content) · [Source revisions](alpha/studios.json) |
| Phases 1 and 2 | [Listening room](https://idea.backpine.com/files/8b62778b-ebf1-417d-a9ef-ad82b141576e/content) · [Audio and picture results](av/results) |
| Phase 3 | [Build the HTML locally](phase3/README.md) · [Direct encoder results](phase3/results) |
| Phases 4 and 5 | [Reader comparison](https://idea.backpine.com/files/3e0a8d90-ce3d-482a-9344-369b71e4556a/content) · [Packet checks](phase45/results/inputs.json) |
| Phase 6 | [Decoder comparison and masks](https://idea.backpine.com/files/91d9701d-c918-4d7c-9790-07f8bb8d00cc/content) · [Original hashes](phase6/results/renders.json) |
| Phases 7 and 8 | [Final gallery](https://idea.backpine.com/files/5f505a65-9c6a-45ba-8787-45d4b10d82d8/content) · [Per-clip URLs and checksums](phase78/results/publication.json) |

Append a hash and a key to the gallery link, for example `#flight`, `#lens` or `#cuts`. Play all respects the active search and collection. The gallery is a playback convenience. Use the original 1080p movies for checking fine texture and codec behavior.

| Number | Collection | Film keys in display order |
| --- | --- | --- |
| 01–06 | Voice and transcripts | air, margin, echo, desk, halo, news |
| 07–12 | Typography | print, lift, weight, code, tape, spring |
| 13–18 | Motion | dawn, glass, coil, fold, tide, space |
| 19–24 | Simulated data | bars, race, timer, weather, route, steps |
| 25–30 | Musical motion | record, rack, bass, notes, wave, chime |
| 31–36 | Multiple sources and edits | split, lens, switch, curtain, double, cuts |
| 37–45 | Original and feature studies | orbit, signal, camera, mosaic, cadence, detail, rewind, hevc, parallel |
| 46–51 | Opacity, audio and reimport | flight, iris, ladder, broadcast, prism, loop |

The six speech designs share the same take and use individual backing scores. The [catalog](phase78/catalog.mjs), [generator](phase78/generate.mjs), [studio templates](phase78/studio) and [sample-time synthesizer](phase78/score.mjs) rebuild the 36 new projects. The earlier [studios](films) remain editable source. Mosaic and Parallel deliberately render the same film using different worker counts. Paper fan, The looking glass and Portrait in HEVC are masters 16, 32 and 44. They exercise HEVC encoding. Film 51 decodes the result of film 44.

## Proposed product structure for multiple hardware families

**Design discussion only.** No SDK integration or new published package is part of this checkpoint.

One public SDK API should serve Studio, the CLI and application callers. People should be able to install native rendering once and move a project between machines without changing any film source. The SDK already has an optional platform package pattern in [its manifest](../../packages/sdk/package.json) and [raster loader](../../packages/sdk/src/raster/library.ts). A complete video backend has a larger responsibility than a raster library. It must be able to prepare media, choose a compatible decode-to-encode path, and own the GPU surfaces from start to finish.

| Layer | Owner and responsibilities | Changes when adding hardware |
| --- | --- | --- |
| SDK | Film semantics, scene evaluation, timing, asset requests, output options, cancellation, progress and errors | Ideally none |
| Renderer install | Optional user-facing package, platform selection, protocol negotiation and diagnostics | Add the supported OS and CPU builds |
| Shared media runtime | File indexing, timestamps, audio, MP4, job coordination, common caches, tests and metrics | Share code across all backends |
| Device backend | Device discovery, surfaces, decoder and encoder sessions, compositing, formats, synchronization and lifetime | Implement or extend a backend and qualify it on real devices |

A workable naming convention would be `@tongue-core/renderer` as the opt-in installer, with platform artifacts such as `@tongue-core/renderer-linux-x64`. These names are proposals. Keep one install choice for the user. Ship binaries by OS and CPU architecture. At runtime pick a device and a compatible set of graphics and codec APIs. Different vendors can share an implementation where the APIs and behavior agree. One vendor can require different implementations across operating systems. Drivers remain system dependencies.

The first package could assemble the existing helpers behind a versioned worker interface. A separate process makes crashes and cancellation easier to contain. The SDK should pass a render plan, frame requests, display lists and immutable resource IDs. The worker should retain image resources and use GPU-local handles internally. Avoid sending decoded video frames through the process boundary. Keep one shared interpretation of the timeline. Do not introduce an independent film interpreter per GPU. A job should report the actual backend, device, driver, codec settings, waits, transfers and failure stage.

The SDK has to select a provider **before media preparation**. Its [current capability probe](../../packages/sdk/src/backends.ts) looks for FFmpeg-backed encoders. A strict native request must be able to reach import, probing, preview preparation and export on a machine without FFmpeg installed. A runtime can be installed yet be unable to render one specific project.

1. Probe the runtime version, available devices and supported media combinations. Run a small real decode, surface sharing, composite and encode test where needed. Cache the result against device, driver and runtime versions.
2. Preflight the requested file profiles, effects, color, dimensions, worker budget and output codec. Choose one compatible path for the job. A machine that supports separate decode and encode operations can still lack a supported way to share the surfaces.
3. Offer explicit strict-native and compatibility policies. Strict native fails early with the unsupported asset or operation identified. Automatic selection can use a legacy route only if policy permits it, with a visible reason. A genuinely FFmpeg-free distribution must be usable without installing the legacy provider.
4. Start with the qualified AMD Linux path. Try the same VAAPI surface contract on Intel Linux, then evaluate separate NVIDIA and Apple implementations and Windows graphics interop. These are candidate targets, not validated systems. Every backend runs the same studio, timestamp, transparency, audio, resource lifetime and failure tests.
5. Gate wider rollout on actual project coverage and repeatable speed, memory and correctness measurements. Make version negotiation, installation tests, upgrades, driver changes and failure recovery part of release testing. The SDK should not require identical release cycles for every driver backend.

### What still needs work before general release

- **Inputs and formats.** The reader currently reads entire files with a 256 MiB limit and a one-million-sample bound. The tested MP4s use simple tables and edits. The lab WebMs use a finite track and matching VP9 Profile 0 alpha blocks. Expand seeking, fragmented files, streaming, codecs, reordered pictures, rotation, pixel formats, HDR and color management as needed.
- **Hardware constraints.** We exercised progressive 8-bit 4:2:0 SDR with limited-range BT.709 video, the lab AVC reference patterns and HEVC closed I/P sequences. The final masters are 1080p30. A 30 Hz output grid can sample variable input cadence. Arbitrary output frame rates and resolutions are unqualified.
- **Long-form resource use.** The helper allows 18,000 preparation ticks. The audio input bound is five minutes with mono or stereo sources. The short-clip muxer uses in-memory spools and 32-bit offsets. Extend these before long-form and large-file use. Measure simultaneous jobs, memory under pressure, device loss, cancellation, partial writes, cache invalidation and sustained heat.
- **Performance.** Profile GL synchronization, decoder reuse, upload costs, queue depth, worker count and command startup. Test longer representative customer projects. Use per-case medians with matched options and alternate run order. Include cold runs and warm runs as separate comparisons.
- **Reliability.** Investigate the first-frame variant. Keep independent software reference comparisons and deliberate negative controls outside the shipping runtime. Add codec fuzz and malformed-input testing, more alpha timing and edge cases, and compatibility tests on real playback devices.
- **Distribution.** Review redistribution, codec and library licensing, including FDK AAC, before choosing bundled components. Verify clean installs and avoid embedding system driver paths in a portable SDK. The isolated runtime here uses this machine's Linux graphics stack.
- **Production integration.** Port the worker behind the SDK once the contract is clear. Remove the copied SDK and CLI only after coverage is established. Keep the original experiment available as the baseline. No production migration is authorized by this document.

## Recreate the lab

The branch is the source of truth for the code, manifests, measurements, generated studio templates and links. It excludes installed dependencies, local media caches, the raw private videos, host binaries, diagnostics directories and bulk movie exports. Those files occupied most of the previous worktree. The release worktree and the primary checkout are separate.

### Start in a separate worktree

From the main repository, fetch the remote experiment. If a local branch already exists, use its verified up-to-date tip instead of creating it again.

```sh
git fetch origin experiment/gpu-resident
git worktree add ../tongue-core-gpu experiment/gpu-resident
cd ../tongue-core-gpu
bun install --frozen-lockfile
bun scripts/build-rasters.ts --no-wasm
cd experiments/resident
```

The local prerequisites include Linux x86-64-v3, the matching AMD device, Mesa VAAPI, GBM, EGL, GLES, DRM, libepoxy, libva headers, GStreamer codecparsers, WebP, libsndfile, libsoxr, FDK AAC, Rust, a C17 compiler, pkg-config, Python 3, curl, strace, Docker and Bun. Browser checks use Chrome at `/usr/bin/google-chrome` and Playwright Core. The lab used Ubuntu packages with development files extracted locally into `.deps/usr`. For example, from the lab directory on a matching Ubuntu installation with the required package repositories enabled, the following prepares the local header and AAC library paths.

```sh
mkdir -p .deps
(
  cd .deps
  apt-get download libva-dev libfdk-aac-dev libfdk-aac2 libsndfile1-dev libsoxr-dev
  for package in ./*.deb; do dpkg-deb -x "$package" .; done
)
```

The machine also needs the corresponding system runtime libraries and development packages for the graphics, parser and WebP builds. Check [the native build](phase78/build.sh), [the decoder build](phase6/build.sh) and [the runtime mounts](phase78/runtime.sh) against the host. The native-only build skips the older FFmpeg bridge. Building historical comparisons with plain `bash build.sh` requires additional FFmpeg development packages.

### Restore the eleven pinned objects

The studio modules contain the original URLs and hashes. The following was tested against all eleven objects before retiring the worktree. Access to the original media still matters. If a remote object changes, restore the exact original from an authorized archive rather than changing a hash to make a test pass. Only this staging operation requires access to the remote media server.

```sh
python3 - <<'PY'
from hashlib import sha256
from pathlib import Path
import re
import subprocess
import tempfile

raw = Path(".lab/handoff/originals")
raw.mkdir(parents=True, exist_ok=True)
assets = {}
for path in Path("films").glob("**/*.ts*"):
    if not path.is_file() or ".tongue" in path.parts:
        continue
    for url, digest in re.findall(
        r'"(https://media\.tongue\.dev/[^"]+)"(?=[^}]{0,340}?sha256:\s*"([0-9a-f]{64})")',
        path.read_text(),
    ):
        assets[digest] = url

pins = Path("phase45/sources.txt").read_text().split()
assert len(pins) == len(set(pins)) == 11 and set(pins) <= assets.keys()
for digest in pins:
    dest = raw / digest
    if not dest.exists():
        with tempfile.NamedTemporaryFile(dir=raw) as tmp:
            subprocess.run(
                ["curl", "-fsSL", "--proto", "=https", "--retry", "2",
                 "--max-time", "100", "-o", tmp.name, assets[digest]],
                check=True,
            )
            if sha256(Path(tmp.name).read_bytes()).hexdigest() != digest:
                raise ValueError(f"Source mismatch for {digest}")
            dest.hardlink_to(tmp.name)
    if sha256(dest.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Cached source mismatch for {digest}")
    print("Verified", digest[:12], flush=True)
PY
export ORIGINALS="$PWD/.lab/handoff/originals"
```

### Restore the HEVC return fixture

The HEVC case is a local reimport. Use the Phase 4/5 HEVC master, or extract `44-hevc.mp4` from the saved `tongue-benchmarks-1080p.zip` master archive. Both files and the reimport input were checked against the same SHA-256. Set `BENCHMARK_ZIP` to the local archive path before using the second option. The 540p gallery download has a different codec and is unsuitable for this test.

```sh
set -eu
if test -f out/p45/hevc-n.mp4; then
  cp out/p45/hevc-n.mp4 films/loop/input.mp4
else
  unzip -p "$BENCHMARK_ZIP" 44-hevc.mp4 > films/loop/input.mp4
fi
echo 'e5e8c5607c1a60b3e4679c0ae3e86d81ef7690c66feebe7e83af6752e1152ba7  films/loop/input.mp4' | sha256sum -c -
```

The other local audio fixture, `films/prism/assets/prism.wav`, is committed. The six musical families use generated WAVs. Original speaker recordings and precomputed transparency are referenced by their existing pins.

### Run, verify and review locally

Use a clean output folder. The suite refuses to reuse `.lab/p78/jobs/suite` or `out/p78/suite`. Use another worktree or move previous results somewhere safe if rerunning. The lab writes measurements to versioned results paths, so compare the diff with this checkpoint before replacing reference data.

```sh
(
  set -eu
  export ORIGINALS="$PWD/.lab/handoff/originals"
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
)
```

The isolated runtime sets `TONGUE_NATIVE_AV=1`, `TONGUE_DIRECT_VA=1`, `TONGUE_NATIVE_INPUT=1`, `TONGUE_DIRECT_DECODE=1` and `TONGUE_NATIVE_PREP=1`. These are lab switches used with the private CLI and `--resident`. They are independent historical controls. Do not turn the entire set into the customer-facing API.

The fresh run creates three primary groups of local artifacts.

- `.lab/p78/jobs/suite/films/` holds the generated, editable projects. The neighboring cache holds imported media and editing copies. Trace files are under `.lab/p78/jobs/`.
- `out/p78/suite/` holds each master, preview, poster, profile and verification record. `out/p78/offline.html` embeds all viewing copies. The site version is built separately.
- `phase78/results/` contains the review metadata. The per-film timing and two-pass comparison snapshots preserve extra evidence from the checkpoint. A single rerun does not rebuild those historical comparisons.

To retest the existing site without publishing, run `bun phase78/test.mjs "$(jq -er .url phase78/results/publication.json)"` against the matching saved audit. The [publication runbook](phase78/README.md#reproduce-locally) separates uploading from local verification. Keep the existing review links and hashes for later comparisons.

### Final checklist before trusting a new machine

1. Confirm the selected render node, driver, real decoder and encoder, surface-sharing path and actual output profile.
2. Start cold. Confirm that the inspector, posters, proxies, audio preparation and gallery copies succeed with FFmpeg tools and libraries unavailable.
3. Check frame identity and timing, including holds, variable timestamps, reverse windows, partial ranges and multi-worker boundaries. Decode representative outputs with an independent reference as well.
4. Check opacity against black and white, watch the transcript occlusion, and compare poster opacity with an editing copy. Check lip sync and listen to Prism in stereo.
5. Verify that unsupported files and devices fail cleanly. Review both frame and audio hashes. Keep any new discrepancy visible until it has been explained.
6. Record environment, peak memory, per-stage and end-to-end timings, declared fallbacks and project coverage. Compare to the same film on the same hardware.

The next product decision is the SDK-to-runtime contract and how to qualify one backend. Start with a thin opt-in path on the existing AMD system, keep the production default unchanged during evaluation, and run this corpus again before adding a second hardware family.
