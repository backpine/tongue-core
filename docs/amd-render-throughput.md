# AMD studio export performance

This measurement compares the AMD renderer on `5b7fe5a` with `ed9ffeb` on `perf/amd-render-throughput`. It covers the [51-studio integration set](../tools/certify/README.md#historical-integration-profile). The product walkthrough described in the earlier [performance study](render-performance.md) is a different workload.

## Results

| Pass | Before FPS | After FPS | Change |
|---|---:|---:|---:|
| Warm export | 72.36 | 93.73 | +29.5% |
| Warm end to end | 64.84 | 81.42 | +25.6% |
| Cold export | 69.24 | 96.04 | +38.7% |
| Cold end to end | 42.85 | 50.50 | +17.9% |

The warm batch took 158.7 seconds before and 126.4 seconds after, saving **32.3 seconds** on 343 seconds of source material. The first batch took 240.2 and 203.8 seconds respectively.

Export FPS uses the CLI's reported export interval. End-to-end FPS includes process startup, device checks, media preparation, audio and final file delivery. Each rate is total frames divided by total seconds. Cold means fresh studio and media caches. Warm reuses those imports. Both passes start a new CLI process per studio. Neither requires an empty OS file cache.

| Warm export | Before FPS | After FPS | Change |
|---|---:|---:|---:|
| Graphics only (27) | 69.15 | 116.39 | +68.3% |
| Decoded footage (24) | 75.73 | 78.96 | +4.3% |
| All except Prism and Tape (49) | 89.30 | 97.81 | +9.5% |
| Prism | 12.14 | 39.42 | +224.6% |
| Tape | 15.10 | 64.51 | +327.1% |
| Air | 44.04 | 71.66 | +62.7% |
| Flight | 34.02 | 37.78 | +11.0% |
| Bars | 141.72 | 153.12 | +8.0% |
| Cuts | 111.46 | 112.26 | +0.7% |
| Lens | 57.96 | 55.54 | -4.2% |
| Margin | 116.26 | 107.69 | -7.4% |
| Switch | 70.14 | 64.12 | -8.6% |
| Curtain | 85.09 | 74.81 | -12.1% |
| Split | 78.35 | 55.04 | -29.8% |

38 of 51 studios improved on the full warm run. Split had the largest slowdown. Its decode time increased from 0.45 to 1.71 seconds. The same studio ran at 81.1 and 78.8 FPS in the cold comparison. Treat individual short exports as samples. For footage-heavy studios, the next experiment should measure decoder work and time waiting on shared video surfaces separately.

Three more paired runs used the first 72 frames of 14 studios, reversing build order in the second pair. These include several of the full-run regressions. Each column below shows the median export FPS across the three runs.

| Studio | Before | After |
|---|---:|---:|
| Prism | 12.1 | 34.3 |
| Tape | 13.9 | 50.3 |
| Bars | 87.5 | 93.3 |
| Air | 35.8 | 51.6 |
| Cuts | 83.5 | 82.8 |
| Margin | 74.0 | 73.7 |
| Lens | 45.8 | 45.5 |
| Flight | 28.5 | 31.5 |
| Mosaic | 49.3 | 49.0 |
| Split | 59.5 | 59.2 |
| Curtain | 59.2 | 59.2 |
| Switch | 54.7 | 54.7 |
| Rewind | 59.5 | 59.5 |
| Chime | 92.9 | 93.4 |

## What changed

The first question was how much of each frame goes into drawing, converting pixels to the encoder's format, and waiting for the hardware. A few studios had many thin rotated borders on separate transparent layers. The renderer was shading the entire rectangle around each border, then sampling it again when projecting that layer onto the scene. Baseline Prism and Tape accounted for 22.3% of warm export time with only 420 of 10,290 frames.

1. **Avoid shading empty pixels.** The shared GPU rasterizer divides eligible borders into disjoint rectangles. Mapping each rectangle back to the shape lets it skip the ones that are entirely outside or inside the hole. The remaining pixels run the original shader in the original draw order. For a normal, unblurred perspective layer containing just that border, the test also includes neighboring source pixels needed for interpolation. Uncertain edges stay in the draw.
2. **Reduce wasted clears.** The Linux renderer skips depth clears and tests where nothing can write depth. For layers starting with a large hollow border, it avoids a pooled allocation more than twice the required area. It still clears the entire allocation. A discarded experiment that limited the clear to the layer bounds changed Flight at frame 33. Applying the allocation limit to every layer also failed that check.
3. **Overlap the encoder with the next draw.** AMD keeps one converted frame pending using the existing three surfaces. A GPU fence records when both color planes are ready. The CPU can queue the next draw before waiting on that fence and submitting the previous frame to VA-API. Finishing the movie always submits the last picture. The shared timer tracks separate query pairs for both frames. Decode synchronization stays unchanged.

A separate instrumented run covered the first 30 frames of each example. Times are milliseconds per frame. GPU draw and conversion clocks can overlap CPU waiting, so the columns are independent.

| Studio | GPU draw before / after | GPU conversion before / after | CPU wait before / after |
|---|---:|---:|---:|
| Prism | 69.36 / 23.17 | 0.81 / 0.82 | 70.06 / 14.37 |
| Tape | 54.75 / 11.89 | 0.79 / 0.83 | 56.37 / 6.08 |
| Air | 7.37 / 6.11 | 0.40 / 0.43 | 8.35 / 0.24 |
| Bars | 1.84 / 2.10 | 0.82 / 1.03 | 3.01 / 0.32 |
| Cuts | 0.72 / 0.84 | 0.51 / 0.53 | 1.57 / 0.08 |
| Flight | 6.30 / 6.23 | 0.53 / 0.64 | 7.04 / 0.52 |

### Isolating the changes

The following worker-only experiment measures how each step affects throughput. Each cell is 60 frames divided by the median elapsed time of three fresh worker processes. These use the first 60 frames at the same resolution and quality. Worker startup is included. Studio import, audio and MP4 packaging are excluded. The 36 elementary video streams matched the baseline for their studio byte for byte.

| Cumulative change | Prism FPS | Tape FPS | Bars FPS |
|---|---:|---:|---:|
| Baseline | 12.3 | 13.1 | 95.1 |
| Skip transparent border tiles | 13.5 | 17.7 | 95.9 |
| Also limit pooled texture size and unused depth work | 29.4 | 43.1 | 93.7 |
| Also overlap AMD encoder submission | 34.6 | 50.2 | 100.3 |

## Reproducing the comparison

The host was a Ryzen 7 7730U with integrated Radeon graphics, Mesa radeonsi 25.2.8, Linux x64 and Bun 1.4.5. Each pass rendered 343 seconds of 1920 × 1080, 30 FPS footage and graphics. The private bundle's manifest SHA-256 is `6fe64bdc15272fabb35c65481778230384f1c44b359ffff76d9b473ec3f6df96`. Check the manifest and source file hashes before running.

Build each revision on the same device. Give each revision its own clean copy of each studio and an empty media cache. Run the following for every studio in manifest order and repeat in reverse order with the prepared media. Save each movie before the next run. Disable FFmpeg and ffprobe during export. Use GPU timing only for a separate diagnostic pass.

```sh
TONGUE_MEDIA_CACHE="$cache" TONGUE_FFMPEG=/unavailable/ffmpeg TONGUE_FFPROBE=/unavailable/ffprobe \
  bun packages/cli/src/bin.ts render "$studio/film.tsx" --renderer amd --json \
  --qp 12 --workers 1 --out "$movie"
```

The [installed CLI benchmark](../tools/certify/README.md#comparable-timings) now accepts `full` in place of a frame count. It saves the SHA-256 of every movie outside the timed interval. Compare only like-for-like builds on the same host and driver. The baseline used the source CLI above, with a fresh output path for every sample.

## Accuracy checks

- All 51 complete MP4s matched the baseline byte for byte on both passes. Each build processed 10,290 frames per pass, with 7,749 frames decoded on the GPU. Worker counters reported zero software video frames, video uploads, full-frame readbacks or surfaces retained at completion.
- Three paired 72-frame trials across 14 studios and the nine 30-frame timing samples also matched. Altogether, 153 pairs of files and 23,874 output frames per build were compared.
- The Linux GPU rasterizer produced matching SHA-256 digests for each raw RGBA and I420 frame checked before encoding. The 439 frames include every frame of Prism and Tape and 19 frames from the raster parity fixtures. The baseline and candidate used the same film plans, assets and sample positions.
- Rust coverage tests check every skipped pixel against the rounded rectangle distance function, including all four potential source samples for projected layers. They also check disjoint tiles and conservative handling of dense strokes, small geometry, unequal radii and a projection crossing the camera plane.
- The installed AMD renderer passed 64 output cases covering 1,696 frames. These include one frame, two frames and the first three-slot queue wrap for both H.264 and HEVC. All 47 reference studios passed on each of the AMD and CPU paths. FFmpeg is used for independent verification of output files.

These comparisons apply to this driver and workload. Apple and NVIDIA need their own hardware runs before release.
