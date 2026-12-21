# @tongue-core/sdk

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
