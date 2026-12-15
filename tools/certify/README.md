# Renderer qualification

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

Keep production GPU changes on hold through the qualification, SDK contract and shared native media phases. The experiment at 9abbc19 is the initial device-specific comparison.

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
