# Native media runtime

This package provides the shared renderer runtime for Linux x64 and Apple silicon. It reads compressed packets, prepares audio, mixes aligned stems, encodes AAC and writes MP4. Video decoding, rasterization and video encoding belong to a device provider. The SDK keeps its existing default and has no dependency on this package.

## Use the npm packages

Install the CLI and this host in the same project with Bun 1.4.5 or newer.

```sh
bun add @tongue-core/cli@next @tongue-core/renderer@next
bun run tongue doctor --json
```

The package manager resolves the optional dependencies for the current platform. The host checks their platform,
API and library checksums before use. The reported digest for a package installation
identifies the library checksum manifest. Upgrade or repair those packages through
the package manager. Keep the lockfile to reproduce an installation. The host still
needs the system libraries and GPU permissions described below.

## Check the actual processing path

```sh
tongue doctor --renderer amd --json
tongue render film.tsx --renderer amd --hardware-decode --gpu-timing --json
```

Pin a provider when fallback would invalidate a comparison. The SDK equivalent is
`nativeRenderer({ renderer: "amd", video: { hardwareDecode: true } })` before opening
the film. Keep that provider around the whole program. Pass `gpuTiming: true` to
`renderVideo` to collect timings. The default selection policy stays the same.

- `--hardware-decode` requires a qualified GPU for preparation and export. In particular,
  a small VP9 alpha source that needs CPU decoding on NVIDIA is rejected before export.
  Older NVIDIA packages without the counters must be upgraded for this mode.
- `profile.device` identifies the preparation provider and revision, export provider,
  package, device, fallback reason if any, and one report per worker. Inspect
  `softwareVideoFrames`, `videoUploads` by reason and `hostFrames` separately. A held
  frame can be reused without a new upload. A seek can decode multiple pictures.
- `--gpu-timing` adds milliseconds for drawing and output conversion on supported
  Linux GLES devices. The host also times the existing conversion wait, codec submission
  and compressed output drain. Unavailable counters are null. Worker times overlap.
  Divide delivered frames by elapsed wall time for throughput.
- Native video import checks every four-second segment and the final partial segment
  before replacing the previous preview. A recoverable device failure in automatic mode
  retries inspection, poster and segments together under the CPU cache revision.

## Apple silicon

On macOS 14 or later, use native arm64 Bun. The CLI discovers the Metal
registry ID, verifies the Apple package and tests hardware decode and encode
for H.264 and HEVC. Use `--renderer apple` to pin it and
`--encoder videotoolbox-hevc` to request HEVC. Default delivery is H.264.
The SDK entry points are `@tongue-core/renderer/native` for discovery and
`@tongue-core/renderer/apple` for a strict device. Supply the selected
provider in an SDK renderer layer before opening the film.

From a checkout with Rust and Xcode Command Line Tools, run `bun run build:native renderer-apple`,
then `bun run verify:hw renderer-apple` with FFmpeg and FFprobe available for independent
inspection. See the [Apple guide](../../docs/apple-renderer.md) for the complete
hardware suite and npm release process.

## Build and verify

The first supported build host is Ubuntu 24.04 on x86-64 with the workspace installed, Bun 1.4.5 or newer, Rust, a C17 compiler, apt, dpkg and the standard codec library dependencies. Use the Ubuntu repositories including Universe and Multiverse. No root install is needed. Run from the repository root.

```sh
bun install --frozen-lockfile
bun run build:native media-linux-x64 raster-linux-x64 renderer-cpu renderer-amd
bun run verify:hw media-linux-x64 raster-linux-x64 renderer-cpu renderer-amd
bun run verify renderer
bash packages/renderer/qualify.sh
```

`build.sh` and `sources.sh` build the `@tongue-core/media-linux-x64` payload; each device package
owns its backend build script. Each payload and its `build.json` are committed (see
[the publishing lifecycle](../../RELEASING.md)). The build uses the Cargo lockfile and the exact Ubuntu package versions and SHA-256 values in audio.sha256. If a pinned build is retired from a mirror, provide the matching .deb in packages/renderer/target/.deps or review an update to the lock. The media binaries and libraries are in `packages/media-linux-x64/target/bin`. A local manifest detects damaged installations and also versions the PCM cache. It is generated on the build host. Distribution will need an independently trusted artifact digest and a review of codec redistribution terms.

The qualification script requires Docker and strace. It mounts the tools and their library dependencies into a pinned image, disables external networking, makes the workspace read-only, limits memory to 768 MiB and audits process launches and library loads. It prints an evidence directory. The renderer's own tests are portable. The media contract (`test/contracts/media.ts`) runs from the platform packages that ship media tools, through `bun run verify:hw`.

Independently check the resulting movies on a verifier host with FFmpeg and FFprobe. The following command runs outside the native environment.

```sh
bun tools/certify/packaging.ts "$EVIDENCE_DIR"
```

## Effect API

```ts
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { NativeMedia } from "@tongue-core/renderer";

const inspect = Effect.gen(function* () {
  const media = yield* NativeMedia;
  const index = yield* media.inspect("clip.webm", 0);
  const unit = index.streams[0]?.packets?.[0];
  if (unit) return yield* media.demux("clip.webm", unit);
  return undefined;
});
await Effect.runPromise(inspect.pipe(
  Effect.provide(NativeMedia.layer({ cache: ".tongue/media" })),
  Effect.provide(BunServices.layer),
));
```

- Call inspect without a start index for metadata or with an index for up to 1,024 packets per track in decode order. Offsets refer to the same immutable source. Use readRange for decoder configuration. Demux returns compressed bytes and an optional VP9 mask.
- Prepare normalizes supported sound to stereo 48 kHz PCM16. The cache key includes the source digest and runtime identity. A hit verifies the WAV digest. The caller owns cache retention and disk quotas.
- Mix takes aligned stereo WAV stems and linear gains. A short stem contributes trailing silence. The engine retains ownership of timeline, fades and processor semantics. Encode accepts a start and length in stereo sample frames and writes length-prefixed AAC access units with the priming delay and presentation length.
- PackageMovie takes ordered video segments and the audio spool. Each video packet begins with a big-endian 32-bit length and a one-byte key flag followed by an Annex B access unit. The result is an interleaved fast-start MP4 with 64-bit media offsets. Each job stages in the output filesystem and publishes by rename. Allow space for a copy of the interleaved compressed payload during packaging.

## Qualified boundaries

| Path | Current limits |
| --- | --- |
| Inspection | Regular files up to 1 TiB, MP4 metadata up to 64 MiB, one million indexed samples, 32 MiB per packet read. MP4 payloads are skipped when indexing. WebM is buffered and capped at 256 MiB. |
| Demux | Non-fragmented AVC, HEVC and AAC-LC MP4 with simple edits, VP9 WebM with optional paired alpha. Additional codecs, orientations and complex edits need separate support. |
| Audio | PCM16 WAV and FLAC mono or stereo, 8–192 kHz. AAC-LC from one 48 kHz MP4 audio track. Up to two hours, 64 aligned stems. AAC export is 48 kHz stereo. |
| Packaging | Closed segments with fixed parameter sets, no reordered pictures, even dimensions, integral frame rates that divide 48,000, up to two hours and one million combined packets. The tested fixtures use 30 fps SDR. |

An 8 GiB sparse MP4 exercises seek and extent handling. A six-minute WAV exercises streaming beyond the previous five-minute limit. The upper bounds are rejection limits. They do not certify sustained operation at the maximum. The source for the shared reader, audio encoder and box writer originated in the experimental branch at 9abbc19.

## NVIDIA on Linux x64

On Linux, `auto` tries AMD, then NVIDIA, then software, and keeps the first that qualifies. A machine whose only supported GPU is NVIDIA therefore uses it for import, Studio previews and export without a flag. When both an AMD and an NVIDIA GPU qualify, AMD is used, including integrated AMD graphics. Use `--renderer nvidia` to choose NVIDIA there, or to stop instead of falling back. `--hardware-decode`, `--raster gpu` and `--qp` without a vendor follow the same order but never use software. An explicit `nvenc-h264` or `nvenc-hevc` encoder on the native host also selects NVIDIA. Pin a device with a PCI address from the access report, for example `--device 0000:01:00.0`. A failed pin or export stops the job.

```sh
bun packages/cli/src/bin.ts doctor --renderer nvidia --json
bun packages/cli/src/bin.ts render path/to/film.tsx --renderer nvidia --out movie.mp4 --json
bun packages/cli/src/bin.ts render path/to/film.tsx --renderer nvidia --encoder nvenc-hevc --workers 2 --out hevc.mp4
```

For the SDK, import `nvidiaRenderer` from `@tongue-core/renderer/nvidia` or call `nativeRenderer({ renderer: "nvidia" })`. Provide the resulting layer around both film import and rendering, as in the AMD example below.

The worker needs an NVIDIA driver with Video Codec SDK 13 support, NVDEC and NVENC, GLVND, GLES 3.2, headless EGL, CUDA graphics interoperability and libepoxy. It uses the driver libraries directly. No CUDA toolkit or display server is required. The rendering user needs access to the NVIDIA devices and the driver information under `/proc/driver/nvidia/gpus`. In a container, expose video, graphics, compute and the selected GPU. The AMD permissions helper only applies to DRM render nodes.

Each worker matches EGL and CUDA by PCI address. For hardware decoding, it uses NVDEC and copies the mapped NV12 planes to GLES textures on the GPU. The shared Rust raster draws into the same context. A shader packs the result into NV12, then CUDA copies the two planes to a single CUDA array registered with NVENC. Mapping, unmapping and synchronizing prevent either codec from reusing a live buffer. Only compressed video returns to the host during export. Posters read back one image. The host retains audio, MP4 assembly, cancellation and atomic publication.

### Tested profile

- Tested on a GeForce RTX 5080 with driver 620.73.04 on Linux Mint 22.3 x86-64. Qualification probes both H.264 and HEVC. Use `doctor` to refresh the device report after a driver change.
- Progressive 8-bit limited-range SDR input in H.264 or HEVC MP4, and paired VP9 alpha WebM. On this GPU, NVDEC requires at least 128×128 for VP9 and 144×144 for HEVC.
- If either VP9 source dimension falls below the selected GPU's decoding minimum (for example, a 160×90 transparent WebM), the worker automatically uses `libvpx.so.9` to decode color and alpha on the CPU. Install `libvpx9` on Ubuntu 24.04 or Linux Mint 22 if needed. The worker uploads each requested picture at its original size. Studio previews, composition and NVENC output use the same GPU path. Other codecs, malformed clips and device failures do not trigger this fallback.
- In the export JSON, `profile.device.workers[].cpuVp9Frames` counts uploaded color/alpha pairs per worker, excluding holds. `hostFrames` still counts GPU readbacks. No CPU renderer package or FFmpeg is needed for this fallback.
- Even output dimensions at 24, 25, 30, 50 or 60 fps. On this device the round-trip minima are 146×128 for H.264 and 144×144 for HEVC. Both axes are capped at 4096 and the picture at 4096×2160 pixels total. Output uses closed groups with no B-frames. The default is H.264 with constant QP 12. Use `--qp` from 1 to 51.
- One or two workers. The limit applies per coordinator. Other exporters and processes can consume NVENC sessions. If opening a session fails, stop competing encodes and rerun `doctor`. The surface estimate covers NV12 storage. The VRAM and GTT sample fields are unavailable on this backend and report zero.

### Build and test

The checkout includes the hardware-tested payload. To rebuild on an Ubuntu 24.04 compatible host, use Bun, Rust with Cargo, a C17 compiler, curl, Python 3, apt and dpkg. The build downloads pinned development headers into the ignored package target and verifies checksums before compilation. It builds the Rust reader and raster from source.

```sh
bun install --frozen-lockfile
bun run build:native renderer-nvidia
bun run verify:hw renderer-nvidia
bun run verify:nvidia
```

The hardware suite needs FFmpeg and FFprobe for test inputs and independent inspection. The installed regression also uses strace and the reference suite's Ubuntu FFmpeg 6.1.1 build. It checks catalog repair, CLI and Studio, traces native library and device access, and compares against the pinned picture and audio hashes. It checks the original 160×90 VP9 inputs against black and white backgrounds without resizing them. The hardware suite also checks reverse playback and transparency at 64×64 and 128×128. Evidence is saved under `.bench`. Run the suites sequentially to avoid competing for sessions.

## NVIDIA on Windows x64

`@tongue-core/renderer-nvidia-win32-x64` runs the same NVDEC, GLES and NVENC worker on Windows 10 or 11 x64. Automatic selection on Windows means NVIDIA, since it is the only native backend there: `--renderer auto`, `--renderer nvidia`, a `--device` PCI address and an `nvenc-h264` or `nvenc-hevc` encoder all select it. Without any of these the CLI keeps the FFmpeg reference path.

```sh
bun packages/cli/src/bin.ts doctor --renderer nvidia --json
bun packages/cli/src/bin.ts render path/to/film.tsx --renderer nvidia --out movie.mp4
bun packages/cli/src/bin.ts render path/to/film.tsx --encoder nvenc-hevc --workers 2 --out hevc.mp4
```

- The worker and media tools require the x64 Microsoft Visual C++ runtime. If Windows reports a missing `VCRUNTIME140.dll`, install the x64 Microsoft Visual C++ Redistributable.
- The worker needs an NVIDIA driver 551.76 or newer (NVENC API 12.2) and uses the driver's own `nvcuda.dll`, `nvcuvid.dll` and `nvEncodeAPI64.dll`. No CUDA toolkit is needed. The GLES 3.2 context comes from WGL on a hidden window.
- On laptops with integrated graphics the worker asks Windows for the NVIDIA GPU before it creates the context, then checks that OpenGL and CUDA share it. If they do not, it says so; set the Windows graphics preference for `bun.exe` to High performance.
- `@tongue-core/media-win32-x64` carries the audio and inspect helpers with their libsndfile, soxr and fdk-aac DLLs. VP9 below the NVDEC minimum decodes with libvpx linked into the worker.
- Qualification is cached per device and is invalidated when the driver DLLs change.
- Tested on an RTX 4000 Ada Generation Laptop GPU (Intel Arc integrated graphics alongside) with driver 553.05 on Windows 11 Enterprise: the full `TONGUE_TEST_NVIDIA=1 bun tools/certify/output.ts` suite (61 cases, H.264 and HEVC up to 4096×2160 at 60 fps, VP9 alpha at 64–128, overlay with audio) passes, and the 1080p demo film renders at about 80 fps with two workers.

Building needs Visual Studio Build Tools (MSVC v143 and a Windows SDK), Rust for `x86_64-pc-windows-msvc`, Bun and vcpkg (`VCPKG_ROOT`, or `C:\tools\vcpkg`):

```sh
bun packages/media-win32-x64/build.ts
bun packages/renderer-nvidia-win32-x64/build.ts
TONGUE_TEST_NVIDIA=1 bun tools/certify/output.ts
```

On Windows, run Bun with stdin closed or attached to a terminal (`</dev/null` in scripts): Bun waits about 30 seconds on an inherited stdin pipe that never closes.

## AMD Linux SDR provider

Phase 6 adds an opt-in video backend in this workspace. The first tested device is AMD Renoir on Linux x86-64 with Mesa radeonsi. The SDK retains its FFmpeg default. The native CLI probes the device automatically. No markup changes are needed.

On the Ubuntu build host above, also provide pkg-config, Python 3, libepoxy, GBM, libdrm and GStreamer codecparsers development files. The script extracts pinned VA headers locally. Runtime requirements include a writable AMD DRM render node, Mesa EGL/GLES 3.2, GBM, DMA-BUF import, libva-drm, the radeonsi VA driver and GStreamer codecparsers. Only the bitstream parsers from GStreamer are used. No GStreamer pipeline or codec plugin is involved.

```sh
bash packages/renderer-amd/build.sh
bun packages/cli/src/bin.ts render path/to/film.tsx --renderer amd --out out/film.mp4 --json
```

Use `--device /dev/dri/renderD129` to pin a particular node if that is its path on your system. Otherwise selection enumerates render nodes and checks their vendor and actual VA and EGL device identity. The provider verifies the local library manifest and requires successful AVC and HEVC qualification before accepting a film. The probes decode a small committed AVC fixture, import the surfaces into GLES, composite, encode with VA, package and reopen the results. The SDK exposes whether qualification was fresh or cached. Construct a new provider after a driver or runtime change.

```ts
import { Effect } from "effect";
import { openFilm, rendererLayer, renderVideo, TongueServices } from "@tongue-core/sdk";
import { amdRenderer } from "@tongue-core/renderer/amd";

const main = Effect.gen(function* () {
  const provider = yield* amdRenderer();
  return yield* Effect.gen(function* () {
    const film = yield* openFilm("path/to/film.tsx");
    return yield* renderVideo(film, { out: "out/film.mp4", workers: 1 });
  }).pipe(Effect.provide(rendererLayer({ provider, policy: { native: true, gpuVideo: true } })));
});
const result = await Effect.runPromise(main.pipe(Effect.provide(TongueServices.layer)));
```

### Scope and limits

- H.264 and HEVC support 24, 25, 30, 50 and 60 fps at even sizes from 128 pixels on each axis through 4K. This includes 1080×1080, 1080×1920, 3840×2160, 2160×3840, 4096×2160 and 2160×4096. Both use limited-range SDR, 8-bit NV12 and a closed GOP, with QP 12 by default.
- The planner checks the scaled, even output against each codec's device limits. The visible picture can have up to 4096 pixels on either axis and 4096 × 2160 pixels total. The coded surface rounds up to 16 rows and either 16 columns for H.264 or 64 columns for HEVC (minimum coded width 192 for HEVC). Coded area is limited to 8,847,360 pixels for AVC or 8,912,896 for HEVC. Padding replicates the edge and the MP4 shows the requested size. Very large custom shapes may exceed these limits after padding.
- Set `video("clip.mp4", { maxSize: 4096 })` to retain the original detail of a 4K source. The default asset limit is 1920 on the long edge. The AMD importer keeps the five supported integer source rates when the sample count matches. Other source clocks use the existing 30 Hz sampling grid. For very wide or tall footage the proxy may retain the original dimensions to keep both axes encodable.
- Run `bun run verify:hw renderer-amd` after building the AMD backend to check the GPU directly with FFmpeg and FFprobe as external verifiers. The local native regression suite runs the same checks against the packaged CLI.
- The direct decoders accept a subset of progressive AVC and HEVC MP4, plus paired VP9 WebM color and mask tracks. The codec parsers reject unsupported picture structures. Varying source timestamps map to the presentation clock. Each native video slot identifies a source and a requested frame. A hold can reuse its texture. Separate slots let a transition request two times from the same source.
- Local and downloaded originals use the native inspector, PCM cache, poster and proxy operations during import. The engine's own image formats are available. Unsupported formats fail. A poster requires one CPU readback for the SDK's QOI still. Proxies stay on the device through encode and pack alpha below the picture.
- One to four workers split the requested range into ordered, non-overlapping pieces. Automatic scheduling uses one on short exports and up to two for longer films. The memory preflight is an estimate. The NV12 surface budget starts at 256 MiB per worker and grows with the output and the two largest input pictures. Each worker also limits spare raster targets to 192 MiB. Neither limit covers live layers, glyphs, driver padding or the driver's own allocations. Processor stems and time-stretched clips still require a full mix.
- CPU work includes project evaluation, compressed data, the SDK's audio effects, native AAC and MP4 assembly. The provider never calls an FFmpeg fallback. A caller-supplied sound processor or arbitrary film code can execute its own programs. Qualify those separately.

### Ownership and failure handling

1. The SDK owns film planning, sample mixing, progress and cancellation. Provide the renderer around both opening and rendering. The CLI only loads the optional package when selected.
2. The renderer validates the profile and runs an isolated Bun worker for each contiguous piece. Effect scopes own subprocesses and output staging. The parent checks frame counts, counters and the packaged streams before replacing the destination.
3. Each worker owns a single device. VA and GLES share the checked DRM node. The engine supplies typed frame requests and display lists. The Rust reader lends compressed packet views until the next read. The codec keeps reference pictures pinned, pairs VP9 alpha, and seeks from keyframes. VA surfaces are imported through DMA-BUF. Their exported file descriptors close immediately after import.
4. The Rust raster borrows the current GLES context. An attached raster has no host readback targets. A clip leaving the frame releases both its decoder and texture. The encoder converts the composite directly to NV12 planes. Only coded output is mapped. Closing the job releases the encoder, decoders, raster, context and device. A cancelled process also loses its private driver handles on exit.
5. The typed device report records application transfers, VA surface counts, waits, decoded frames and per-worker memory. Peak surface bytes use visible or codec-aligned NV12 extents. Driver VRAM and GTT values are samples of the single DRM client's fdinfo every 15 surface waits. Zero means the kernel may lack those fields. RSS is a separate process high-water mark. These figures can overlap. Do not add them together.

The prototype informed the codec parameter builders and shaders. Device ownership, scheduling, compressed packet reads, import and worker contracts live in the maintained packages. A new backend should satisfy the SDK provider contract, supply its own qualification and device session, and reuse media operations and the [qualification suite](../../tools/certify/README.md). No experimental checkout is required to build or run this backend.

## Software video on Linux x86-64

Run `bash packages/renderer-cpu/build.sh` with a C++20 compiler and the shared libraries for OpenH264, libde265, libvpx, libyuv, x264 and x265. The exact development packages are pinned in video.sha256. The runtime checks the shared object hashes. Qualification encodes, packages and inspects a frame with each encoder. Use `cpuRenderer()` from `@tongue-core/renderer/cpu` with `rendererLayer({ provider, policy: { native: true } })`.

AVC and HEVC in MP4 and paired VP9 alpha in WebM share the packet index with the AMD implementation. All inputs are sampled at 30 Hz. Software workers decode on demand, retain a bounded set of pictures per slot, and seek from a keyframe on a reverse miss. The native or embedded WebAssembly CPU raster consumes I420 or I420A. Direct x264 and x265 bindings write ordered AVC or HEVC pieces for the shared AAC/MP4 path. The x264 quantizer is capped at CRF plus two to preserve small text. The default is x264 veryfast at CRF 14. Automatic scheduling chooses one to four workers.

Output requires even dimensions up to 4096×2304 (HEVC minimum 64×64) and integer frame rates up to 120 that divide the 48 kHz audio clock. Profiles are limited to 8-bit SDR. Each worker owns its decoder slots, encoder and raster. The preflight estimates memory, and up to 16 workers may be requested. Sources with unsupported media, layouts or color ranges fail explicitly. See [qualification](../../tools/certify/README.md) for the hardware-free execution and independent reference checks.

## Qualification and resource limits

- `tongue doctor --json` runs fresh probes, even with a warm cache. SDK callers can pass `refresh: true` to `nativeRenderer`. Successful results can be reused for up to 24 hours under `TONGUE_MEDIA_CACHE` (default `~/.cache/tongue`). Each record depends on the current boot, provider and verified runtime, probe fixture, Bun version and system codec or GPU library identities. Custom library paths force a fresh probe. An unavailable cache is safe. The provider still checks access on every selection and checks the node and driver around GPU work. Worker errors invalidate the record.
- The native project manifest checks the generated files by name, inode, size and modification time. Missing posters or proxy segments cause a new import. This is a local freshness check. For untrusted inputs use pinned source digests. A single packaging process writes all four-second proxies for a source, validating the batch before publishing.
- The worker budget uses frame size, the largest active inputs, logical cores, available RAM and inherited Linux cgroup v2 limits. The start event and result profile explain the choice. `--workers` requests an explicit count, subject to the profile, memory and frame count. A coordinator limits concurrent video children to four GPU and sixteen CPU workers, including media preparation. Separate processes have independent limits.
- Exports use a staging directory beside the destination. Concurrent writers to the same path in one coordinator are rejected. Stalls, failures and cancellation release worker slots and staging data. A running export never silently retries on another backend. On device loss, run `tongue doctor` and submit a fresh job. Export workers have a three-minute progress deadline. Whole-file proxy and media tasks allow two hours.
- Ordinary mixes of timelines longer than 30 seconds evaluate the requested interval in four-second windows. The dither sequence follows the absolute sample offset. Stretched audio and sound processors keep the full timeline for continuity. Decoded input audio can still occupy memory for its full length. Budget scratch disk for the mixed WAV, compressed streams, and interleaved MP4 data.

## Install and verify the offline CLI

From the workspace root on the supported build host, build the desired providers, the Linux rasters, the CLI and its dependencies together. The offline CLI includes the native host and a pinned catalog. The standard CLI keeps its FFmpeg default.

```sh
bun run pack:native
install_dir=$(mktemp -d)
cp -r dist/native-linux-x64/bundle/. "$install_dir"
(
  cd "$install_dir"
  bun install --frozen-lockfile --ignore-scripts
  node_modules/.bin/tongue renderer install --json
  node_modules/.bin/tongue doctor --json
  node_modules/.bin/tongue init sample --template promo
  node_modules/.bin/tongue render sample --out sample.mp4 --json
)
```

For a ready-to-run offline copy, move the entire `dist/native-linux-x64/installed` folder
to a trusted location. This variant already includes Bun dependencies. The smaller `bundle`
uses the normal registry or cache for third-party JavaScript packages during installation.
Both require Bun, compatible system libraries and the host drivers described above.
`@tongue-core/media-linux-x64` includes the audio library notices in `target/bin/licenses` and matching Ubuntu
source archives and packaging patches in `target/sources`. The pinned paths and hashes
are in its `audio-sources.sha256`. Run `dpkg-source -x FILE.dsc` there to unpack each source.
Review third-party terms before distribution. Neither workflow modifies system groups or drivers.

## Backend installation and upgrades

The [release process](../../RELEASING.md) versions these npm packages separately.

| Package | Responsibility |
|---|---|
| `@tongue-core/renderer` | Selection, installation, media, worker coordination and qualification |
| `@tongue-core/renderer-amd` | AMD native decoder, GPU compositor and encoder |
| `@tongue-core/renderer-nvidia` | NVDEC, GLES composition and NVENC on NVIDIA |
| `@tongue-core/renderer-nvidia-win32-x64` | The NVIDIA worker built for Windows x64 |
| `@tongue-core/media-win32-x64` | Audio and inspect helpers for Windows x64 |
| `@tongue-core/renderer-cpu` | Native software decoder and encoder, paired with SDK rasterization |

On first use, the offline host checks access to AMD devices, then NVIDIA, and selects the newest package in
the local catalog matching the platform, backend API, media protocol and SDK render protocol.
It verifies the catalog against the install manifest, then checks the archive digest before
reading package metadata. It writes only known libraries and their checksum manifest to a
temporary folder and verifies the bytes before renaming it into place. Each worker receives
the selected directory explicitly. Backend API checks also run against the loaded library.
Automatic selection can qualify software when neither GPU is available, and reports why each was passed over.
Pinning AMD or NVIDIA fails with the diagnosis instead. Use `tongue renderer install --renderer cpu` to prepare software in advance.

The installation defaults to `$XDG_CACHE_HOME/tongue/renderers` or `~/.cache/tongue/renderers`.
Set `TONGUE_RENDERER_HOME` to choose another trusted, user-writable location. Never point it at
a project folder. A warm start rechecks the selected libraries against the pinned manifest.
Keep the original tarballs for cache repair. The project media cache is independent.
`tongue doctor --json` reports the version, source, digest, path, device access and fallback
reason. The render report records the actual backend package under `profile.device.backendPackage`.

To upgrade, install the next trusted bundle alongside the previous one. Its catalog pins the
available archives. Old and new packages use distinct directories by version and digest, so
an earlier bundle can still use its own packages. For a custom SDK deployment, set both
`TONGUE_RENDERER_CATALOG` (the path to `renderers.json`, with `tarballs/` beside it) and
`TONGUE_RENDERER_SHA256` (the SHA-256 of the trusted catalog). These overrides select a local
source of executable code. Only accept values from trusted configuration. Digests detect
corruption and do not authenticate a replacement of the entire installation. The workspace
uses sibling build directories during development. No registry fetch runs during selection.

For SDK integrations, import `nativeRenderer` from `@tongue-core/renderer/native`. Acquire a provider once per program in Effect, before importing any projects. Pass `renderer: "nvidia"`, `renderer: "amd"` or `renderer: "cpu"` to pin a provider. Supply known export options as `video` to resolve software or hardware constraints before import. An explicit GPU policy requires a qualified hardware provider.

```ts
const provider = yield* nativeRenderer();
const result = yield* Effect.gen(function* () {
  const film = yield* openFilm("sample");
  return yield* renderVideo(film, { out: "sample.mp4" });
}).pipe(Effect.provide(rendererLayer({ provider, policy: { native: true } })));
```

The layer covers media preparation for Studio, build, inspection and stills. Stills use a host RGBA readback for the requested image and the embedded raster for PNG. Sheet labels are drawn locally. The no-readback guarantee applies to AMD and NVIDIA video exports. The SDK and CLI can still run a caller's own film code and sound processors, so external programs in those extensions require a separate audit.

## Tongue Renderer access on Linux

Run `tongue doctor` as the rendering user. A successful read/write open of the AMD render node is sufficient. Existing distribution groups and session ACLs work. For `refresh-session`, start a fresh login or SSH connection. For `blocked`, check device policies and container mappings. A container must receive the render device and a suitable supplementary group or ACL from the host.

For a local account with `permission-denied`, an administrator can optionally grant the dedicated `tongue-render` group. Review the installed script and its dry run first. Use a trusted copy for privileged execution. The CLI never runs sudo.

```sh
helper=node_modules/@tongue-core/renderer/bin/tongue-render-access
cat "$helper"
"$helper" --dry-run grant "$(id -un)"
sudo "$helper" grant "$(id -un)"
# Reconnect, then run tongue doctor
```

This requires udev and the acl tools. It adds a named group ACL to AMD render nodes now and on device changes, preserving their owner, distribution group and ACL mask. This grants the account GPU access for all its applications. The rule excludes display control nodes. Restrictive ACL masks may require administrator review. To remove membership, run `sudo "$helper" revoke "$(id -un)"` and end existing sessions. The shared rule and group remain for other members. Access inherited through other groups or desktop sessions is independent.

Run `bash tools/certify/access.sh` from the checkout on the Ubuntu test host to check the rule syntax, collision handling, membership changes and read/write permissions in disposable accounts.
