# @tongue-core/renderer-nvidia

## 0.2.2

### Patch Changes

- ed9ffeb: Skip transparent regions of large rounded borders in the shared GPU rasterizer. On Linux, avoid oversized textures for these layers and skip unused depth passes. On AMD, overlap drawing the next frame with submitting the previous frame to the hardware encoder.

## 0.2.1

### Patch Changes

- 058cda3: Keep video metadata and preview segments together when native preparation falls back to CPU. Validate drawing instructions consistently across WebAssembly, CPU and GPU. Share device planning and qualification across native renderers. Add optional hardware-only video decoding and GPU timing, and report the selected provider, device limits and video uploads.

## 0.2.0

### Minor Changes

- ddb64ae: Add opt-in NVIDIA rendering on Linux x64. Use `--renderer nvidia` for NVDEC input, GPU composition, Studio previews and NVENC H.264 or HEVC output. Use `--device` with a PCI address to select a particular GPU. Transparent VP9 clips below the GPU decoding minimum use libvpx on the CPU. NVIDIA export profiles report these uploads as `cpuVp9Frames`.
