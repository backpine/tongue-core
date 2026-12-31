# @tongue-core/renderer-apple

## 0.2.0

### Minor Changes

- ed96db5: Add Standard and Maximum H.264 exports on Apple silicon. Set `appleH264Quality` in the SDK or `--apple-h264-quality standard` in the CLI for smaller delivery files. Maximum and omitted quality retain the previous VideoToolbox setting. The renderer requires the new Apple output protocol.

## 0.1.2

### Patch Changes

- ed9ffeb: Skip transparent regions of large rounded borders in the shared GPU rasterizer. On Linux, avoid oversized textures for these layers and skip unused depth passes. On AMD, overlap drawing the next frame with submitting the previous frame to the hardware encoder.

## 0.1.1

### Patch Changes

- 058cda3: Keep video metadata and preview segments together when native preparation falls back to CPU. Validate drawing instructions consistently across WebAssembly, CPU and GPU. Share device planning and qualification across native renderers. Add optional hardware-only video decoding and GPU timing, and report the selected provider, device limits and video uploads.

## 0.1.0

### Patch Changes

- 12bce2e: Select Metal and VideoToolbox automatically on qualified Apple silicon Macs. Support native SDR export, posters, segmented proxies and device diagnostics. Separate Linux media tools from the portable host and rebuild the shared GPU libraries.
