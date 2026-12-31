# @tongue-core/sdk

## 0.3.0

### Minor Changes

- ed96db5: Add Standard and Maximum H.264 exports on Apple silicon. Set `appleH264Quality` in the SDK or `--apple-h264-quality standard` in the CLI for smaller delivery files. Maximum and omitted quality retain the previous VideoToolbox setting. The renderer requires the new Apple output protocol.

## 0.2.2

### Patch Changes

- 6375aff: Support FFmpeg video decoding, rendering, and Windows paths on win32:

  - `@tongue-core/film`: accept Windows drive paths (`C:\...`) in asset sources and extract asset names across both `/` and `\` separators.
  - `@tongue-core/sdk`: decode video frames through Windows named pipes (`\\.\pipe\...`) with pull-based backpressure on win32 (leaving POSIX FIFOs unchanged), await decoder exit on close to prevent `EBUSY` cleanup races, tolerate concurrent content-addressed bundle renames on Windows, format Windows paths for FFmpeg concat lists and template resolution, normalize CRLF output from `ffmpeg`/`ffprobe`, and fail deterministically when a portable remote-media build has no media store.
  - `@tongue-core/cli`: treat `--device` or `--hardware-decode` without an explicit `--renderer` as requesting native `auto` rather than conflicting with the win32 `ffmpeg` default.
- 4deab0d: Render with NVIDIA on Windows x64. `--renderer nvidia` now qualifies and renders on Windows with the new `@tongue-core/renderer-nvidia-win32-x64` package: the same NVDEC, CUDA, GLES and NVENC code as Linux, on an OpenGL ES 3.2 context from WGL, with the audio and inspect helpers in `@tongue-core/media-win32-x64`. On laptops with integrated graphics the worker asks for the NVIDIA GPU and checks that OpenGL and CUDA share it. Windows needs NVIDIA driver 551.76 or newer. Native workers and media helpers no longer inherit stdin, and renames of freshly written files retry briefly on Windows while another process still holds them. On Linux NVIDIA stays opt-in.
  A bare `--out` file name no longer fails on Windows with `AlreadyExists: FileSystem.makeDirectory (.)`.
  On Windows an `--encoder nvenc-h264` or `nvenc-hevc` pin without `--renderer` now uses the native NVIDIA renderer, which works with drivers older than FFmpeg's NVENC needs (570).
  `--renderer auto` (and a generic GPU request) selects NVIDIA on Windows, where it is the only native backend; Linux and macOS selection is unchanged.
  A failed render worker now reports its innermost error (for example `Device initialization · Cannot enumerate CUDA devices`) instead of the tail of its stack trace.
  Backend checksum manifests with Windows line endings are accepted.
- Updated dependencies [6375aff]
  - @tongue-core/film@0.1.0

## 0.2.1

### Patch Changes

- 8233e06: Build and import films on local Windows volumes without Developer Mode or administrator rights. The SDK uses NTFS junctions for editor types and build assets. When Windows refuses a file symlink, the SDK tries a hard link and then a copy. Reimporting a linked asset from a local file also preserves the original cached media on all platforms.

## 0.2.0

### Minor Changes

- 058cda3: Keep video metadata and preview segments together when native preparation falls back to CPU. Validate drawing instructions consistently across WebAssembly, CPU and GPU. Share device planning and qualification across native renderers. Add optional hardware-only video decoding and GPU timing, and report the selected provider, device limits and video uploads.

### Patch Changes

- Updated dependencies [058cda3]
  - @tongue-core/engine@0.1.0

## 0.1.1

### Patch Changes

- ddb64ae: Add opt-in NVIDIA rendering on Linux x64. Use `--renderer nvidia` for NVDEC input, GPU composition, Studio previews and NVENC H.264 or HEVC output. Use `--device` with a PCI address to select a particular GPU. Transparent VP9 clips below the GPU decoding minimum use libvpx on the CPU. NVIDIA export profiles report these uploads as `cpuVp9Frames`.

## 0.1.0

### Patch Changes

- 12bce2e: Select Metal and VideoToolbox automatically on qualified Apple silicon Macs. Support native SDR export, posters, segmented proxies and device diagnostics. Separate Linux media tools from the portable host and rebuild the shared GPU libraries.
