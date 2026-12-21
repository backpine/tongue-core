# @tongue-core/renderer

## 0.3.0

### Minor Changes

- 058cda3: Keep video metadata and preview segments together when native preparation falls back to CPU. Validate drawing instructions consistently across WebAssembly, CPU and GPU. Share device planning and qualification across native renderers. Add optional hardware-only video decoding and GPU timing, and report the selected provider, device limits and video uploads.

### Patch Changes

- Updated dependencies [058cda3]
  - @tongue-core/engine@0.1.0
  - @tongue-core/sdk@0.2.0

## 0.2.0

### Minor Changes

- ddb64ae: Add opt-in NVIDIA rendering on Linux x64. Use `--renderer nvidia` for NVDEC input, GPU composition, Studio previews and NVENC H.264 or HEVC output. Use `--device` with a PCI address to select a particular GPU. Transparent VP9 clips below the GPU decoding minimum use libvpx on the CPU. NVIDIA export profiles report these uploads as `cpuVp9Frames`.

### Patch Changes

- Updated dependencies [ddb64ae]
  - @tongue-core/sdk@0.1.1

## 0.1.0

### Patch Changes

- 12bce2e: Select Metal and VideoToolbox automatically on qualified Apple silicon Macs. Support native SDR export, posters, segmented proxies and device diagnostics. Separate Linux media tools from the portable host and rebuild the shared GPU libraries.
- Updated dependencies [12bce2e]
  - @tongue-core/sdk@0.1.0
