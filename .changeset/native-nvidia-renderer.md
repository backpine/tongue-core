---
"@tongue-core/cli": minor
"@tongue-core/sdk": patch
"@tongue-core/renderer": minor
"@tongue-core/renderer-nvidia": minor
---

Add opt-in NVIDIA rendering on Linux x64. Use `--renderer nvidia` for NVDEC input, GPU composition, Studio previews and NVENC H.264 or HEVC output. Use `--device` with a PCI address to select a particular GPU. Transparent VP9 clips below the GPU decoding minimum use libvpx on the CPU. NVIDIA export profiles report these uploads as `cpuVp9Frames`.
