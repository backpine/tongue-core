# Renderer qualification

## Local native regressions

For a focused run, build with `bun run build:native renderer-amd`, then run
`bun run verify:hw renderer-amd`. Give the current process access to the AMD render node.
If your account already belongs to the render group and the current login
predates that grant, `sg render -c 'bun run verify:hw renderer-amd'` activates it for one run.

The output cases live in `packages/renderer/test/output-cases.ts`. The planner
tests run without a device. The host verifier uses the CLI to render the same
cases with automatic H.264 selection and explicit AMD HEVC. It inspects the
codec, visible rectangle, level, frame rate, audio duration and worker counters.
FFmpeg independently decodes every picture and checks the far corner for
incorrect cropping, repeated frames and timing drift. Selected cases import the
output again, including portrait 4K, 128×4096, 4096×128 and footage crossing a
proxy segment boundary. A two-worker 4K fade joins H.264 and HEVC sources.
The test prints a fresh `.bench/output-*` directory containing the movies and reports.
After the last independent check passes, `evidence.json` records the suite digest,
repository revision, working tree status, installed or workspace CLI, requested backend,
limits, actual driver, package digest, preparation policy and per-case counters.
The reader checks each worker's contiguous share of the film and compares peak
surface memory with the per-worker budget recorded by the planner.
Keep this with the run logs. The release stamp in `build.json` identifies the tested payload.

Run `bun run verify:native` from the repository root on a Linux x64 AMD host. This
rebuilds the native kit, runs the focused checks on the installed CLI, runs
the renderer and release tests, and checks 47 studios
on AMD and CPU against the committed reference hashes. Each backend runs in Docker
without network access. The host uses FFmpeg to generate and verify the reference.
The command also checks recovery and runs the installed CLI and Studio on both paths.
It exits with an error if AMD is unavailable or any required check fails.

Use `bun run verify:native --matrix` to add 750 paired exports and independent
frame and PCM comparisons. Results are in the fresh `.bench/regression.*` directory
printed at startup. Open `amd/movies/index.html` or `cpu/movies/index.html` there
for the short comparison reports. Neither command needs GitHub or the private
historical corpus. Long timelines and historical comparisons are separate runs.

Install the [build dependencies](../../packages/renderer/README.md), Docker,
strace, curl, FFmpeg and FFprobe before running. Use a login with Docker access.

## Manual qualification

Run from the repository root with the workspace installed and the native rasters built. Use Bun, FFmpeg with x264, and FFprobe for the reference path. The runner uses the public SDK. Each bundle contains actual film modules. Only execute trusted bundles and obtain the digest independently from the builder.

```sh
mkdir -p .bench/certify
base=$(mktemp -d .bench/certify/run.XXXXXX)
digest=$(bun tools/certify/run.ts pack "$base/bundle")
build=$(git rev-parse HEAD)
bun tools/certify/run.ts run "$base/bundle" "$digest" "$base/reference" "$build" native
bun tools/certify/run.ts run "$base/bundle" "$digest" "$base/candidate" "$build" gpu
```

Copy the entire bundle to a second checkout to test a different machine. Supply that checkout's build ID. Keep output under the checkout so the modules resolve the same film package. A final case ID restricts a run to a single studio. Use a new output directory on every run. Each run verifies the manifest and pinned source bytes, materializes isolated projects, then writes MP4s, per-case profiles and a final versioned run.json. A missing report means the run failed or was interrupted. The native, wasm and gpu names refer to the SDK raster used with lossless software x264. They provide controlled comparisons and make no claim of GPU residency.

Use the amd profile below for the native pipeline. The experiment at 9abbc19 remains a historical comparator.

## Reference profile v1

The fast profile uses 47 miniature film modules, 320 × 180 at 30 Hz and stereo 48 kHz output. Every module is executable through the SDK. The [catalog](catalog.ts) maps each case to its behaviors. The engine and SDK tests cover exact CPU and WASM raster parity, glyphs, clip math, cancellation and cache behavior independently. The [versioned reference](reference.json) pins the CPU build, tool versions, input digest, decoded I420 and decoded PCM digests. The PCM represents delivered sound after AAC priming and trimming to the program length. Preserve the original lossless inputs for channel and delay checks.

Capture a candidate reference with the checked-out CPU build and the tools named in reference.json. Run twice with independent output directories. Review changes, including the input digest, before replacing reference.json in a separate commit. The capture command only writes a fresh destination. It cannot silently update an existing reference.

```sh
bun tools/certify/reference.ts "$base/bundle" "$digest" "$base/reference" "$base/capture"
diff -u tools/certify/reference.json "$base/capture/reference.json"
```

For comparison runs on newer builds, the build ID is expected to change. Keep the hashes pinned. Distribute the reviewed capture folder with the bundle to avoid regenerating the reference on the device under test. The FFmpeg and FFprobe dependency is in the reference and checking tools. The test inputs are committed synthetic fixtures. Run assets/generate.sh only when intentionally revising them.

## Historical integration profile

Recover the **51 complete studio projects** from the separate experiment, with no production GPU code. The Git object and authorized access to the original pinned media are required. Recover master 44 from the 1080p benchmark archive delivered with the experiment. This contains personal recordings. Keep all restored data private. The import uses the 11 original SHA-256 values and verifies the reimported HEVC master against the archived audit. It never fetches unpinned material from a project at render time.

```sh
history=$(mktemp -d .bench/certify/history.XXXXXX)
pin=$(bash tools/certify/import-history.sh "$BENCHMARK_ZIP" "$history/bundle")
bun tools/certify/run.ts run "$history/bundle" "$pin" "$history/plans" "$build" plan
bun tools/certify/run.ts run "$history/bundle" "$pin" "$history/flight" "$build" native flight
```

Omit the final ID to render all 51. The plan mode imports assets, plans each project and checks exact dimensions, frame rate and duration. This is a larger integration corpus. Its materialized 1080p outputs use the selected comparison encoder. The historical HEVC settings, GPU residency and previous audio results are documented in the [original audit](https://github.com/backpine/tongue-core/blob/9abbc199fe27113d4495907f43c58c5d6fcfc697/experiments/resident/HANDOFF.md). The short-profile reference capture intentionally refuses long raw output buffers.

## Coverage and limitations

| Area | Executable evidence | Still required before a general support claim |
| --- | --- | --- |
| Layout, text, vectors, motion and paint | Picture studios, engine features and SDK raster parity | More fonts, scripts, fractional bounds, morph and camera combinations |
| Media, images and opacity | Timeline cases, clips with 40 pictures over 60 ticks, VP9 against black and white, historical cutout and iris | Additional codecs, non-square pixels, arbitrary frame rates and HDR |
| Audio and delivery | Stereo clicks, 44.1 kHz tones, fades, mixing, silence and a one-frame file | Long drift, larger channel layouts, customer processor chains and more packaging profiles |
| Editing and assets | SDK video, cache and remote media tests, UI playback tests, cold integration plans | Long remote sessions, document changes during playback and hardware-specific seek behavior |
| Resource use | SDK budget and worker tests, experimental trace evidence | Real device loss, sustained load, hardware residency measurements and simultaneous users |

These gaps block broader qualification. Add a failing example when fixing a bug. The first VFR fixture caught an early freeze when coded pictures were mistaken for presentation ticks.

## Verify and review

Keep the original reference movies and raw evidence from the pinned revision. For a fresh replay on newer code, compare the decoded hashes with the pinned ones, retaining their actual build ID. Supply the expected candidate commit and raster explicitly.

```sh
bun tools/certify/check.ts "$base/bundle" "$base/capture" "$base/reference" "$base/candidate" "$build" gpu
bun test tools/certify
```

The verifier checks the bundle, case set, movie hashes and build identity before decoding. It inspects video time stamps, dimensions, range, matrix, first keyframe, stereo sample rate, AAC timing and duration. It allows half a tick of video rounding and half a millisecond of movie edit rounding. The CPU and WASM comparisons require identical I420 bytes. For this short lossless GLES comparison the provisional ceilings are 6 code values at any sample and 1 RMS per frame across Y, U and V. All three require identical decoded PCM. These limits only apply to this fixture series and toolchain. Do not use them to clear delivery encoders. Some cases also test frame IDs, source cadence, cuts and opacity independently of the reference. Fault tests cover stale inputs, missing rows, color, motion, timing, channels and strict execution.

Open the candidate's index.html offline. It embeds both movies, profiles, frame stepping, a magnified RGB difference, decoded waveform envelopes and frame errors. Quantitative checks in checks.json use decoded YUV and PCM independently of browser playback. A corrupt run that fails integrity checks must be regenerated. The site is intended for trusted local evidence and may contain paths from the build machine.

### Archived AMD comparison

On the Renoir lab host with Docker, Bun, Rust, VA, GStreamer, EGL, gbm and WebP development packages, run the archived worker in its network-isolated environment. The adapter checks out the pinned lab in scratch space, allows 320×180 AVC in its SDK guard and requests 320×180 editing proxies for the 160×90 sources to meet the hardware encoder minimum. The original compressed inputs and output frame grid stay unchanged.

```sh
bash tools/certify/experiment.sh "$base/bundle" "$base/experiment"
bun tools/certify/experiment.ts "$base/bundle" "$base/experiment"
bun tools/certify/check.ts "$base/bundle" "$base/capture" "$base/reference" "$base/experiment" 9abbc19-adapter experiment
```

The collector requires a successful render device open, surface counts and clean process and library traces. QP 12 and FDK AAC differences are diagnostic. The report checks stream structure and independent markers. Delivery quality, compressed cadence, memory and zero host transfers remain unqualified. Run `bun tools/certify/audit.ts TRACE` for dependency checks, or supply a device JSON and frame count after TRACE for strict counter checks. Capture with `strace -f -qq -s 400 -e trace=execve,execveat,openat -o TRACE`. Strict counters must come from the worker and include the opened device path, decoded, encoded, hostFrames, retainedSurfaces and fallback. Missing evidence blocks certification.

## Foundation checkpoint · 2026-12-14

The 47-case profile rendered 1,411 presentation frames. Two independent CPU runs matched every pinned I420 and PCM hash. A replay through the SDK service boundary also matched. The existing GLES raster had a peak error of one code value and identical PCM on this host. The shell lacked direct render-node access, so this result is a raster compatibility check only. All 51 historical projects imported and rendered at 1080p, totaling another 10,290 frames. Those renders establish integration coverage, separate from a golden visual comparison of all historical masters.

The isolated AMD worker rendered the same 47 inputs on the Radeon render node. Its execution traces passed the dependency gate, and the lowest observed frame PSNR against the CPU reference was approximately 51 dB. The QP 12 and stereo AAC results are for review. Software GLES, lossless x264 and traced hardware runs have different settings. Their timings are not a speedup estimate.

[Native media qualification](../../packages/renderer/README.md) uses a separate, device-independent test matrix. The native reader also indexed all 145 CPU, AMD and historical outputs with correct frame counts and audio duration within the movie clock rounding tolerance. This checkpoint predates the native AMD provider.

## Native AMD qualification

Build the [renderer](../../packages/renderer/README.md) on the host. The isolated runner needs Docker, strace, Mesa runtime libraries and permission to pass an AMD DRM render node to the container. Use a new evidence directory under this checkout. The source checkout, runtime and driver mounts are read-only. Only the selected device, temporary storage and results are writable. No private material is required for the short profile.

With the short bundle and pinned capture from above, run the candidate in isolation, then compare on the host.

```sh
bash packages/renderer-amd/build.sh
bash tools/certify/amd-env.sh "$base/amd" tools/certify/amd.ts "$base/bundle" "$digest" "$build"
bun tools/certify/check.ts "$base/bundle" "$base/capture" "$base/reference" "$base/amd/movies" "$build" amd
bash tools/certify/amd-env.sh "$base/smoke" tools/certify/amd-smoke.ts "$base/bundle"
```

Set AMD_RENDER_NODE to select a device. The runner exposes the chosen node, checks the runtime library list and traces actual process launches and opens. The verifier ties per-studio records to the movie hashes and checks the driver, successful device opens, worker counts, VA allocations and transfers. It rejects missing memory samples. The smoke test uses automatic discovery, checks the pinning failure path, reopens a warm project, interrupts a render, verifies cleanup and renders a trimmed two-worker alpha movie. Corrupting a private copy of the input must leave the previous movie intact.

The short profile compares every decoded I420 frame against the original CPU hashes. Provisional delivery limits are at most 16 levels of error at any sample and at least 45 dB PSNR per frame. It checks frame IDs, cadence, cuts and opacity separately. Re-encoding a held frame may change pixels slightly. Mean squared change below four identifies a held frame in the two cadence fixtures.

For 16-bit stereo AAC the provisional RMS error limit is 150 and the peak error limit is 2,048. The rectangular tick fixtures allow peak error up to 8,192 because the two codecs ring differently at abrupt edges. They must pass an exact per-channel pulse timing check at all eight positions. The verifier rejects clipping, channel RMS changes over one percent and errors above four codes on nominally silent fixtures. The original reference hashes are unchanged. Use the offline report to review differences before expanding these limits or the supported profile.

For the private integration set, reuse the restored historical bundle and its digest. Keep these files local.

```sh
bun tools/certify/run.ts run "$history/bundle" "$pin" "$history/cpu" "$build" native
bash tools/certify/amd-env.sh "$history/amd" tools/certify/amd.ts "$history/bundle" "$pin" "$build"
bun tools/certify/amd-history.ts "$history/bundle" "$pin" "$history/cpu" "$history/amd/movies"
```

The historical check inspects frame and audio timestamps, duration, stream properties, device counters and every decoded picture against the CPU run. A frame below 40 dB fails. It measures decoded stereo PCM differences and verifies sample count. The historical soundtrack measurements are diagnostic. The short suite supplies the channel, click and level gates. All FFmpeg decoding for comparison runs separately on the verifier.

### Phase 6 results on Renoir · 2026-12-15

The amd-linux-sdr30 profile passed on Linux x86-64 with a Ryzen 7 7730U, Mesa 25.2.8 radeonsi and Bun 1.4.5. The 47 short studios came from the pinned bundle in reference.json. The SHA-256 for the 51 private projects was `6fe64bdc15272fabb35c65481778230384f1c44b359ffff76d9b473ec3f6df96`. The historical CPU comparison used efbba136dd992d1728cdcaa4da373821f4a8149a.

| Measurement | Short studios | Full-HD studios |
| --- | ---: | ---: |
| Movies checked | 47 | 51 |
| Frames encoded | 1,411 | 10,290 |
| Workers measured | 47 | 55 |
| Alpha slot updates | 60 | 1,696 |
| Export readbacks | 0 | 0 |
| VA surfaces retained at completion | 0 | 0 |
| Lowest per-frame PSNR against CPU | 51.00 dB | 50.07 dB |

The full-HD run used 48 H.264 and three HEVC outputs. The largest worker measurements were 168,233 KiB of nominal NV12 surfaces, 268,112 KiB process RSS, 483,448 KiB sampled VRAM and 538,988 KiB sampled GTT. These maxima can occur in different workers. The checks establish application behavior on this device. Driver-internal copies remain outside the instrumentation. Concurrent verification and syscall tracing make these runs unsuitable for speedup claims.

The three-source montage caught decoder retention across cuts. The square VP9 fixture caught vertical overflow after rounding a stacked proxy. The animated ring studio exposed heavy driver allocation churn. Reusing the smallest fitting layer reduced its sampled GTT peak from 1,922,924 to 378,860 KiB and preserved the file hash. Across the two implementations, 50 full-HD files matched exactly. The transcript studio changed slightly and still passed at 50.72 dB against CPU. Its final output matched a second clean-checkout render byte for byte. All 47 final short files also matched between the working tree and the clean build.

The first shared peak limit of 3,200 audio codes rejected the stereo and mixed tick cases. Inspection located the largest errors on pulse edges. All eight full-pulse matches landed at zero lag in the correct channels. The delivery gates above separate that case from sustained tones. They are provisional review criteria for these clips. The CPU reference hashes and existing exact checks did not change.

## Native CPU qualification

Build the software provider and run the same locked short bundle without exposing the render node. Use the capture and reference paths from the short run. The verifier runs separately with FFmpeg available.

```sh
bash packages/renderer-cpu/build.sh
CPU_ONLY=1 bash tools/certify/amd-env.sh "$base/software" tools/certify/cpu.ts "$base/bundle" "$digest" "$build"
bun tools/certify/check.ts "$base/bundle" "$base/capture" "$base/reference" "$base/software/movies" "$build" cpu
```

The verifier requires software library opens, no GPU device opens, complete frame accounting, the same output thresholds and no FFmpeg activity in the trace. For the 51 private studios use the historical bundle and pass `cpu` as the last argument of amd-history.ts. Three of those movies exercise x265, the rest use x264. The two multi-worker cases exercise reassembly.

## Local CLI and Studio

Run `bun run pack:native` from the workspace root. Each test below creates or uses a fresh installation outside the repository. The container sees only that installation, the runtime libraries, temporary storage and its result directory. Give each invocation a new result directory.

```sh
installed=$(mktemp -d)
cp -r dist/native-linux-x64/bundle/. "$installed/"
(cd "$installed" && bun install --frozen-lockfile --ignore-scripts)
cp tools/certify/installed.ts "$installed/"
benchmark=$PWD/tools/certify/benchmark.ts
TONGUE_PACKED_ROOT="$installed" bash tools/certify/amd-env.sh "$base/cli-amd" installed.ts
CPU_ONLY=1 TONGUE_PACKED_ROOT="$installed" bash tools/certify/amd-env.sh "$base/cli-cpu" installed.ts
CPU_ONLY=1 bash tools/certify/amd-env.sh "$base/software-smoke" tools/certify/amd-smoke.ts "$base/bundle" cpu
```

Use a fresh evidence directory for each installed run. The runner verifies cold selection and
warm cache reuse, then repacks the real libraries with a synthetic version. A corrupt archive
must fail and an incompatible API must be skipped. A compatible upgrade must qualify and the
original bundle must continue working from its cache. Render reports must identify the selected
backend, including CPU fallback. The installed checks also exercise doctor, init, build, info, check, contact sheets from actual footage, live Studio serving, trimmed exports from a build, two workers, the small-output fallback, software HEVC and strict device rejection. Both worker smoke tests check interruption, recovery, failed publication, staging cleanup and corrupt media. Inspect runtime.txt, process.trace and the JSON reports alongside the MP4s.

### Comparable timings

Use the same installed CLI on a machine with FFmpeg, ffprobe and access to the AMD node. Disable tracing for these measurements. Put clean 1080p30 studio directories containing film.tsx inside the installation so imports resolve to the installed packages. Use the same source for each variant. For the historical bundle, for example, run the following from the checkout.

```sh
cp -r "$history/bundle"/{bars,cuts,flight} "$installed/"
(cd "$installed" && bun "$benchmark" results 90 3 bars cuts flight)
(cd "$installed" && TONGUE_BENCH_NATIVE_ONLY=1 bun "$benchmark" movies full 1 bars cuts flight)
```

Use `full` to render the entire duration of each studio. For same-device comparisons,
match the frame count and MP4 `sha256` in `measurements.json` by studio, variant and
run before comparing speeds. Hashing happens after the CLI exits and is excluded
from the elapsed time. Different encoders can produce different bitstreams.

Set `TONGUE_BENCH_GPU` to `amd` (the default), `nvidia` or `apple`.
Use `TONGUE_BENCH_NATIVE_ONLY=1` to run only that device. Set `TONGUE_GPU_TIMING=1`
for a separate timing run. The first run includes import. The warm summary in
`summary.json` divides total frames by elapsed seconds separately for the CLI and
the exporter. Keep the machine, source, settings and worker count fixed when comparing
two builds. A device without a usable GPU clock reports null drawing and conversion times.

The runner makes independent copies, times the first import separately as run 0 and alternates the order of subsequent invocations. Compare the medians of runs 1–3 in results/measurements.json. The `wall` field covers CLI process creation through exit, including qualification, loading, soundtrack and packaging. The `seconds` field is the exporter's own interval. All variants use one worker. The two GPU paths use VAAPI H.264 at QP 12. The two software paths use the native CPU raster and x264 veryfast at CRF 14. Rate control and GOP implementation differ across the pipelines. Short export timings are workload-specific.

## Local CLI results

Measured on AMD Ryzen 7 7730U with integrated Radeon graphics, Ubuntu 24.04 x86-64, Mesa 25.2.8, Bun 1.4.5. Each sample used the installed CLI in a fresh process, with one worker, 90 frames at 1920×1080 and 30 fps, audio and MP4 packaging. The AMD node was /dev/dri/renderD128. No competing render tests or tracing were active during this pass. The FFmpeg comparison used explicit x264 and VAAPI configurations. Automatic FFmpeg settings can produce different results.

### Warm CLI wall time

| Studio | FFmpeg x264 | FFmpeg VAAPI | Native AMD | Native CPU |
|---|---:|---:|---:|---:|
| Animated chart | 1.70 s | 1.43 s | 1.87 s | 2.77 s |
| Video transitions | 3.04 s | 2.21 s | 1.95 s | 4.33 s |
| Talking head, WebM alpha and captions | 7.18 s | 4.87 s | 4.17 s | 9.64 s |
| Total | 11.92 s | 8.51 s | 7.99 s | 16.74 s |

Each entry is the median of three timed CLI invocations with previously imported media. Totals sum the three studio medians. Qualification and startup are included. The first case has no source video. The last case composites a camera, transparent speaker cutout, captions in front and behind, and speech.

### Warm export time

| Studio | FFmpeg x264 | FFmpeg VAAPI | Native AMD | Native CPU |
|---|---:|---:|---:|---:|
| Animated chart | 1.45 s | 1.18 s | 0.83 s | 1.87 s |
| Video transitions | 2.79 s | 1.95 s | 0.92 s | 3.44 s |
| Talking head, WebM alpha and captions | 6.92 s | 4.62 s | 3.17 s | 8.76 s |
| Total | 11.16 s | 7.75 s | 4.92 s | 14.06 s |

These are the CLI's reported export intervals. They exclude project opening and native provider qualification. Use wall time when estimating a single invocation.

### First CLI invocation per project

| Studio | FFmpeg x264 | FFmpeg VAAPI | Native AMD | Native CPU |
|---|---:|---:|---:|---:|
| Animated chart | 1.90 s | 1.71 s | 1.91 s | 2.83 s |
| Video transitions | 5.03 s | 4.12 s | 6.15 s | 10.21 s |
| Talking head, WebM alpha and captions | 13.21 s | 10.88 s | 9.35 s | 16.56 s |
| Total | 20.14 s | 16.72 s | 17.41 s | 29.60 s |

Each variant began with a separate copy of the source directory. Shared caches and filesystem pages may already have been warm. These single-run figures include proxy creation and should be treated as indicative.

### Output checks

Each native path passed 47 locked short cases and 51 longer 1080p cases. The short suite checks decoded pictures, timing, channel levels and audio events. The longer comparison checks delivery timing, audio length and every frame against the reference, with a 40 dB floor. The lowest observed frame scores were 50.07 dB on AMD and 43.18 dB in software. The AAC packet payloads matched across both native paths for all 98 studios. The AMD workers reported zero full-frame readbacks and zero retained surfaces at export completion. The software path uses host frames by design.

## Native hardening pass 1

Use the locked short bundle, its digest and its approved raw capture from the short suite. Each sandbox writes to a fresh folder. The native runners and the comparison tools run in separate processes and environments. Only the verifier uses FFmpeg.

```sh
bash tools/certify/access.sh
bash tools/certify/amd-env.sh "$base/amd-recovery" tools/certify/amd-smoke.ts "$base/bundle" amd
CPU_ONLY=1 bash tools/certify/amd-env.sh "$base/cpu-recovery" tools/certify/amd-smoke.ts "$base/bundle" cpu
bash tools/certify/amd-env.sh "$base/amd-long" tools/certify/long.ts amd
CPU_ONLY=1 bash tools/certify/amd-env.sh "$base/cpu-long" tools/certify/long.ts cpu
bash tools/certify/amd-env.sh "$base/amd-matrix" tools/certify/matrix.ts "$base/bundle" "$digest" amd
CPU_ONLY=1 bash tools/certify/amd-env.sh "$base/cpu-matrix" tools/certify/matrix.ts "$base/bundle" "$digest" cpu
bun tools/certify/matrix-check.ts "$base/bundle" "$base/capture" "$base/amd-matrix/matrix" "$base/cpu-matrix/matrix" "$base/pairs.json"
```

The matrix exercises 750 matched requests on each backend, built from 47 locked projects. It varies trim position, length, scale, worker count, quantization, H.264 and software HEVC, and stereo AAC bitrate. To smoke-test a subset, pass a count after the backend. The full verifier requires all 750 pairs, matching studio and output hashes, exact decoded lengths, identical PCM, and at least 40 dB PSNR on every paired frame. It checks each full-size trim against the corresponding slice of the original lossless capture. The original 47-case reference and its stricter delivery criteria stay unchanged.

The long test exercises the full two-hour limit as a 160×144 software time-lapse at one frame per second. On AMD it seeks to the final 181 frames of a two-hour 30 fps film at that resolution. Reserve at least 2 GiB of free space for the software test. Keeping both large syscall traces and all rendered movies requires additional storage.

The access test checks the udev rule and uses disposable accounts, vendor fixtures and character nodes backed by the null device. It covers unrelated group and rule collisions, repeat operations, the AMD-only ACL, exclusion of display nodes, and revocation in a new session. It never writes host groups or rules. The recovery tests exercise a lost node through the filesystem service, a forced video-worker exit, three cancellations, a 64 KiB scratch filesystem, conflicting destinations, a failed rename, damaged cached media and a subsequent successful two-worker alpha export. A physical GPU reset and a host hotplug or reboot remain separate hardware tests.

### Measured results on the Renoir host

- 1,500 short exports passed in the isolated runtime. Independent verification decoded 4,053 frames per backend. All 750 pairs had identical PCM. The lowest per-frame PSNR was 47.84 dB between devices and 49.73 dB across 188 full-size trim checks against the lossless capture.
- The two-hour CPU job ran four workers, produced 7,200 video frames and 345,600,000 stereo sample frames, and completed in about 65 seconds. The late AMD trim contained 289,600 stereo sample frames. Both outputs decoded without errors on the verifier host.
- The installed CLI passed the AMD and CPU-only workflows. The local bundle uses content-based archive filenames to keep rebuilt packages distinct when the release version stays fixed. A clean extraction installed with a frozen lockfile. Tests verified the packaged access helper as well as the source copy.
- The 47 short projects and 51 full-HD projects produced matching AAC packet payloads across the two native paths. The AMD full-HD workload reported 10,290 encoded frames, 1,696 alpha slot updates, zero application-level readbacks, and zero retained surfaces.

### Pass 1 CLI timings

The installed Linux x86-64 CLI ran on the Ryzen 7 7730U with Radeon graphics, Mesa 25.2.8 and Bun 1.4.5. The same benchmark command as above measured 48 invocations, 90 frames of 1080p30 per invocation, with one worker, no tracing and separate project copies for each backend. The warm figures include startup and are medians of three repeats. Totals sum unrounded medians. Each output was checked for 90 video frames, full-HD dimensions and AAC audio.

| Warm CLI time | FFmpeg x264 | FFmpeg VAAPI | Native AMD | Native CPU |
| --- | ---: | ---: | ---: | ---: |
| Animated chart | 1.78 s | 1.51 s | 1.16 s | 2.28 s |
| Video transitions | 3.08 s | 2.22 s | 1.22 s | 3.75 s |
| Talking head, WebM alpha and captions | 7.14 s | 4.92 s | 3.41 s | 9.07 s |
| Total | 11.99 s | 8.65 s | 5.80 s | 15.10 s |

| First invocation on each project | FFmpeg x264 | FFmpeg VAAPI | Native AMD | Native CPU |
| --- | ---: | ---: | ---: | ---: |
| Animated chart | 1.88 s | 1.75 s | 1.66 s | 2.76 s |
| Video transitions | 5.27 s | 4.33 s | 5.32 s | 9.89 s |
| Talking head, WebM alpha and captions | 13.24 s | 10.90 s | 8.43 s | 15.91 s |
| Total | 20.39 s | 16.98 s | 15.41 s | 28.56 s |

Warm AMD wall time fell by 33% against FFmpeg VAAPI and 52% against FFmpeg x264. First project invocations include import and proxy work and can share driver and filesystem caches. They showed a 9% total reduction against VAAPI, with a slower first import for the transitions project. Software was slower than FFmpeg x264 on this hardware. The measurements apply to these inputs and settings.

The previous warm AMD total was 7.99 s. Export-only time remained close to five seconds across both passes. Reusing successful device tests accounted for much of the shorter CLI startup. A separate in-process check measured approximately 430 ms for fresh AMD qualification and 10 ms for reuse on this host.

All 47 repository checks passed on a clean run. The CLI regression for a project-local media cache exposed that JSON files outside designated project folders are treated as source. Qualification records now use a `.probe` suffix. The deployed access policy, package publishing, additional hardware backends, physical fault testing and an independent native-code review are outside this run.

### Pass 2 qualification on Linux x64

The Ryzen 7 7730U host ran Bun 1.4.5 and Mesa 25.2.8 on the Renoir render node.
The CLI and renderer host used `0.1.0-rc.14`. The separate AMD and CPU packages
each used `0.1.0-rc.1` and backend API 1.

| Comparison | Result |
|---|---|
| Short projects against the pinned reference | All 47 passed on each backend, covering 1,411 frames per backend. |
| Full-HD projects against the original CPU masters | All 51 passed on each backend. The lowest frame PSNR was 50.07 dB on AMD and 43.18 dB on CPU. |
| Matched exports | All 750 pairs passed. The verifier decoded 4,053 frames per backend and found identical PCM in every pair. Minimum frame PSNR was 47.84 dB between backends and 49.73 dB over 188 full-size trims against the lossless capture. |

The two native paths produced identical AAC packet payloads on all 98 projects.
The full-HD AMD run encoded 10,290 frames with 1,696 alpha updates, zero full-frame
readbacks and zero retained surfaces. Both recovery runs passed. The verifier decoded
the 7,200-frame CPU time-lapse and the final 181 frames of the two-hour AMD timeline.

The extracted offline kit and a frozen-lockfile installation of the smaller bundle
contained identical Tongue packages. The installed CLI and Studio passed in isolated
AMD and CPU-only environments, including rejection of a damaged archive, selection
of a compatible upgrade and rollback to the cached original. Two concurrent installs
on each backend converged on one directory. Reinstalling repaired a damaged library
in a disposable cache on each backend.

A separate build from a clean source tree qualified both devices. Rust can embed
the build path in raster libraries, so use the reported digest to identify a build.
The release preview (now `bun run release --dry-run`, see [RELEASING.md](../../RELEASING.md)) dry-ran six proposed package
versions and left the manifests, lockfile and pending Changeset unchanged. All 48
checks in `bun run verify:full` passed, including the clean installation of the
public packages. This qualification run did not publish any packages.
