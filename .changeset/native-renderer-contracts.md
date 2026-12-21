---
"@tongue-core/engine": minor
"@tongue-core/sdk": minor
"@tongue-core/renderer": minor
"@tongue-core/cli": minor
"@tongue-core/raster-linux-x64": patch
"@tongue-core/renderer-amd": patch
"@tongue-core/renderer-nvidia": patch
"@tongue-core/renderer-apple": patch
"@tongue-core/renderer-cpu": patch
---

Keep video metadata and preview segments together when native preparation falls back to CPU. Validate drawing instructions consistently across WebAssembly, CPU and GPU. Share device planning and qualification across native renderers. Add optional hardware-only video decoding and GPU timing, and report the selected provider, device limits and video uploads.
