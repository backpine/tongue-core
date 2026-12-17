# Tongue video encoder experiment

This is a benchmark prototype for Linux. It measures the cost of passing completed frames to a separate FFmpeg process. The repository stays unchanged. The experiment uses the same x264 codec in both cases and still depends on FFmpeg and its libraries.

## What we measured

| 8-second scene | CLI median SDK time | Library median SDK time | Time saved | CPU time saved |
|---|---:|---:|---:|---:|
| Graphics | 3.678 s | 3.478 s | 5.4% | 8.9% |
| Two-video walkthrough | 13.795 s | 13.580 s | 1.6% | 4.9% |

All four graphics comparisons favored the library path. One of four walkthrough comparisons favored the CLI. Five of eight pairs produced identical compressed video and audio, differing only in the MP4 encoder label. For the other three the workers produced different numbers of encoded pieces and the video bitstreams differed. All eight audio comparisons matched. These measurements give no evidence of better visual quality.

This is a small study on a single machine. The results support measuring on longer production films before investing in a new media backend. See summary.txt for the per-pair changes and profiles.jsonl for the SDK profiles.

## How to read the results

- The CLI path uses the existing subprocess per video piece. The library path sends a pointer to a pooled I420 frame to a Rust thread in the worker. A C adapter uses libavcodec and libavformat to encode and write each piece.
- Both paths retain the normal encoder test, input video decoders, soundtrack, final join and ffprobe checks. A worker can continue drawing the next frame during encoding. The library prototype waits synchronously at the end of a piece. These measurements include differences in scheduling and library startup.
- The first two rows of measurements.csv check a single 60-frame clip on one worker, including asset preparation on first use. Exclude them from performance comparisons. The remaining rows are four runs per method per scene. Order alternates between pairs. Frames 0 through 239 cover graphics. Frames 1230 through 1469 cover the two-video walkthrough in the synthetic benchmark film.
- The SDK reports render_seconds, including setup and join. Wall time covers the child process from launch through exit. CPU seconds sum user and system time for the child and its waited-for descendants. That sum can exceed wall time on a multicore machine. Timing values are in seconds. The soundtrack column only measures the remaining wait after drawing.
- checks.txt compares decoded audio and video hashes in the single-worker case. For parallel runs it compares compressed stream payloads, output piece counts and container bytes after clearing the FFmpeg encoder label. Dynamic work distribution can change keyframe boundaries. Timing differences on short clips are noisy.

## Repeating the test

The measurements used Tongue efbba13, Ubuntu Linux on a Ryzen 7 7730U, Bun 1.4.5, FFmpeg 6.1.1, and the existing native raster. The test uses 1920×1080 at 30 fps, x264 veryfast CRF 14, two encoder threads and a 60-frame keyframe interval. The machine needs the project's installed dependencies, prepared render-bench media, native raster library, Python 3, a C compiler, rustc and the FFmpeg development libraries for avcodec, avformat and avutil.

Run the following from this extracted folder, passing the local project directory.

```sh
bash setup.sh /path/to/tongue-core
```

The script prints a temporary directory and writes the experiment and results there. Allow several GiB for the copied benchmark assets and caches. The source package contains the adapter and harness only. It uses the SDK and film in your local checkout.

## Limits

This code is for the benchmark only. It assumes the fixed encoder configuration above, integer frame rate and the SDK's three rotating frame buffers. The native adapter relies on synchronous release of the frame by this codec, aborts on errors and lacks production cancellation and cleanup handling. A released backend would need explicit ownership checks, robust error handling, compatibility testing and distribution work. This comparison did not exercise hardware encoders, a replacement AAC encoder or a new MP4 implementation.
