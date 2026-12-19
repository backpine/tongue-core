# @tongue-core/renderer-nvidia

## 0.2.0

### Minor Changes

- ddb64ae: Add opt-in NVIDIA rendering on Linux x64. Use `--renderer nvidia` for NVDEC input, GPU composition, Studio previews and NVENC H.264 or HEVC output. Use `--device` with a PCI address to select a particular GPU. Transparent VP9 clips below the GPU decoding minimum use libvpx on the CPU. NVIDIA export profiles report these uploads as `cpuVp9Frames`.
