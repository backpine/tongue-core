# Apple silicon renderer

The CLI's default renderer on a compatible Mac is `apple-macos-sdr`.
It opens the default unified-memory Metal device and requires hardware
VideoToolbox sessions for AVC and HEVC. A device name alone never qualifies it.
The first test machine was a MacBook Pro with M3 Max, 30 GPU cores, 36 GB
unified memory and macOS 14.4 (23E214). Other models must pass the same probes.

## Use it

Use macOS 14 or later and native arm64 Bun 1.4.5 or newer. Leave optional
dependencies enabled. No extra GPU driver, Homebrew codec library or group
membership is required for native delivery.

```sh
bun run tongue doctor --json
bun run tongue render my-film --out film.mp4 --json
bun run tongue render my-film --renderer apple --encoder videotoolbox-hevc --out hevc.mp4
```

Use the `device` from doctor with `--device` to require that GPU. Doctor always
refreshes qualification. The normal cache lasts up to 24 hours and binds the
device, OS build, Bun runtime, probe fixture, package and media digests. A
worker failure invalidates qualification. Check for GPU raster, the expected
encoder and package in the render report. Each export worker should report
zero `hostFrames` and `retainedSurfaces`. `peakVramKiB` is Metal's allocated
size on unified memory. It overlaps process memory.

The SDK keeps its standalone default. Select `nativeRenderer()` from
`@tongue-core/renderer/native` and provide the resulting SDK `rendererLayer`
around import and export together. Use `{ renderer: "apple" }` to pin it.

## H.264 delivery quality

Use `tongue render my-film --renderer apple --apple-h264-quality standard --out film.mp4 --json`
for a smaller MP4. With the native Apple provider in the SDK, use
`renderVideo(film, { appleH264Quality: "standard" })`. The option requires Apple H.264.
Combining it with HEVC, software encoding, QP or CRF fails. It has no effect on the
separate 2.5 Mbps proxy path or AAC settings.

- **Standard** sets only VideoToolbox's average bitrate for rate control. Actual size
  depends on the content. Check `profile.device.appleH264.targetBps` for the video
  target and use `ffprobe` to measure the resulting stream.
- **Maximum** sets only Quality 1.0. Pass `maximum` or omit the option to retain the
  original behavior. This can produce very large files. The encoder decides whether
  it can achieve lossless compression.

| Output | 24, 25 or 30 fps | 50 or 60 fps |
| --- | ---: | ---: |
| 720p | 7 Mbps | 10 Mbps |
| 1080p | 12 Mbps | 18 Mbps |
| 4K UHD | 34 Mbps | 51 Mbps |

Targets use the final scaled pixel count divided by 1920 × 1080, raised to the
power 0.75 and multiplied by 12 Mbps (18 Mbps above 30 fps). Round to the nearest
Mbps with a 1 Mbps minimum. Portrait uses the same budget. Each worker encodes a
separate time range at the full target.

The Apple package must support output protocol 2. Earlier packages lack the
rate-controlled H.264 entry point and fail the renderer's compatibility check.
Update the renderer and its Apple package together.

### Measurements on Apple silicon

We compared the same 1,065 frames of `apps/demo/src/film.tsx` at 1080p30 with two
workers on macOS 27.3.1. The reference was the previous encoder at `61f706c`.
SSIM and PSNR compare decoded frames against that export. The 16 Mbps run used a
temporary change to the base target for evaluation.

| Mode | Video Mbps | MP4 size | SSIM | PSNR |
| --- | ---: | ---: | ---: | ---: |
| Previous default | 45.36 | 202.74 MB | 1 | Identical |
| Maximum | 45.37 | 202.77 MB | 1 | Identical |
| Standard, 12 Mbps target | 11.51 | 52.51 MB | 0.9974 | 50.15 dB |
| Trial, 16 Mbps target | 14.19 | 64.41 MB | 0.9979 | 51.70 dB |

The 12 Mbps target kept small text legible. Fast motion over detailed foliage
softened fine texture. Use Maximum for a master when preserving that detail
matters more than size.

A separate duration test repeated the first 32 seconds of the demo's `launch.mp4`
and trimmed the export to 9,382 frames (312.73 seconds). Standard produced
480.03 MB at 11.94 Mbps video, down from 1,801.57 MB. The AAC packets matched
across all three runs. Maximum matched all decoded reference frames. File size
depends on the scene and device.

## Scope and fallback

- The profile accepts limited-range SDR AVC and HEVC MP4 and paired VP9
  color/alpha WebM. It uses hardware decode into IOSurfaces, a Metal display
  list, and NV12 VideoToolbox output. AudioToolbox handles stereo 48 kHz
  audio and AAC. The shared MP4 writer preserves presentation timing and
  trims encoder priming. Studio may read one poster back. Four-second
  H.264 proxy segments target 2.5 Mb/s and store alpha below the color image.
- Delivery is Rec.709, H.264 by default or HEVC Main, with AAC. The scaled
  width and height must be even, 128 through 4096 inclusive, with no more
  than 34,560 16×16 blocks after rounding each axis up. Supported rates are
  24, 25, 30, 50 and 60 fps. Each worker owns its own GPU context.
  Automatic parallelism is capped at two workers and reduced for short
  films or memory pressure. An explicit request that cannot fit fails.
- The CLI without the host, Intel Macs and older macOS versions default to
  the FFmpeg path. On a supported Mac, explicit software options in auto
  mode select FFmpeg before import. There is no native Mac CPU backend.
  A broken installation, failed qualification, unsupported import or invalid
  output fails clearly. No export is retried with another renderer.
  Install FFmpeg separately and use `--renderer ffmpeg` for the reference path.
- Reinstall optional packages to fix missing or damaged npm binaries. The
  offline kit restores damaged extracted files from its pinned archive.
  Keep the catalog, root manifest, tarballs and CLI together.

## Verify from a checkout

Install Xcode Command Line Tools, Rust with Cargo, Bun, FFmpeg and FFprobe,
Python 3 and Chrome. For the installed regression use a running Docker engine
that can run Linux arm64 and amd64 containers. Copy the Linux
`verify:native` run's `capture/` and `reference/` directories together.
The approved Linux AAC hashes require x86 FMA rounding. The verifier builds
a local Ubuntu image and uses QEMU for just that replay. It decodes the
candidate on the Mac. Candidate processes have FFmpeg disabled.

```sh
bun install --frozen-lockfile
bun run build:native renderer-apple   # builds target/bin and records build.json
bun run verify:hw renderer-apple      # Apple hardware tests; stamps build.json
bun run verify:apple:native /path/to/linux-regression
bun run bench:apple
bun run verify:full
bun run release --dry-run
```

Commit `packages/renderer-apple/target/bin` with its `build.json`: that is what lets either
machine publish it. See [the publishing lifecycle](../RELEASING.md).

Run performance tests alone. The installed regression rebuilds the kit,
exercises installation, upgrades, cache repair, interruption and failed
publication, then runs output tests and all 47 reference films. It records
the loader trace, movie profiles and an offline comparison report under
`.bench/apple.*/`. The benchmark uses the same 360-frame, 1080p30 synthetic test clip
and overlay for every renderer. It records the cold CLI wall time, median
of three warm runs, worker memory and sample MP4s in `.bench/apple-speed-*/`.
The codecs have different quality controls. Compare file sizes alongside fps.

## Publish from the Mac

From a clean checkout of `main`, run `npm login` and `bun run release`.
For an Apple update the release command checks the binary and source digests,
rebuilds when needed and tests the installed backend on the actual GPU.
Other hosts use published packages from npm. No binary transfer is required.
See the [release guide](../RELEASING.md) for version planning and retries.
