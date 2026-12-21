# @tongue-core/media-win32-x64

## 0.2.0

### Minor Changes

- 4deab0d: Render with NVIDIA on Windows x64. `--renderer nvidia` now qualifies and renders on Windows with the new `@tongue-core/renderer-nvidia-win32-x64` package: the same NVDEC, CUDA, GLES and NVENC code as Linux, on an OpenGL ES 3.2 context from WGL, with the audio and inspect helpers in `@tongue-core/media-win32-x64`. On laptops with integrated graphics the worker asks for the NVIDIA GPU and checks that OpenGL and CUDA share it. Windows needs NVIDIA driver 551.76 or newer. Native workers and media helpers no longer inherit stdin, and renames of freshly written files retry briefly on Windows while another process still holds them. On Linux NVIDIA stays opt-in.
  A bare `--out` file name no longer fails on Windows with `AlreadyExists: FileSystem.makeDirectory (.)`.
  On Windows an `--encoder nvenc-h264` or `nvenc-hevc` pin without `--renderer` now uses the native NVIDIA renderer, which works with drivers older than FFmpeg's NVENC needs (570).
  `--renderer auto` (and a generic GPU request) selects NVIDIA on Windows, where it is the only native backend; Linux and macOS selection is unchanged.
  A failed render worker now reports its innermost error (for example `Device initialization · Cannot enumerate CUDA devices`) instead of the tail of its stack trace.
  Backend checksum manifests with Windows line endings are accepted.

### Patch Changes

- a5babf8: Include pinned upstream source archives and vcpkg port patches in `target/sources` (with `audio-sources.sha256`) alongside the Windows audio helpers for libsndfile (LGPL-2.1), soxr (LGPL-2.1+) and fdk-aac.
