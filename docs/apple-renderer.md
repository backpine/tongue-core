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
bun run build:apple
bun run verify:apple
bun run verify:apple:native /path/to/linux-regression
bun run bench:apple
bun run verify:full
bun run release preview
```

Run performance tests alone. The installed regression rebuilds the kit,
exercises installation, upgrades, cache repair, interruption and failed
publication, then runs output tests and all 47 reference films. It records
the loader trace, movie profiles and an offline comparison report under
`.bench/apple.*/`. The benchmark uses the same 360-frame, 1080p30 camera clip
and overlay for every renderer. It records the cold CLI wall time, median
of three warm runs, worker memory and sample MP4s in `.bench/apple-speed-*/`.
The codecs have different quality controls. Compare file sizes alongside fps.

## Hand off the tested binaries

Keep the reviewed source revision identical across machines. Transfer
`dist/apple-arm64.tar.gz` and `dist/apple-arm64.tar.gz.sha256` through a
trusted channel to `dist/` on the Linux release host. These are generated
files, outside version control. Verify the digest against the Mac's evidence.
From the Linux checkout run the following before release staging.

```sh
sha256sum -c dist/apple-arm64.tar.gz.sha256
mkdir -p packages/renderer-apple/target
tar -xzf dist/apple-arm64.tar.gz -C packages/renderer-apple/target
bun scripts/release/apple.ts
```

The staging check binds the archive's library hashes to the Rust, shader,
Objective-C, C and build inputs. Rebuild and retest on the Mac if those
inputs change. Follow [the release guide](../RELEASING.md) on Linux.
