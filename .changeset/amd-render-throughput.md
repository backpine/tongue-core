---
"@tongue-core/renderer-amd": patch
"@tongue-core/raster-linux-x64": patch
"@tongue-core/renderer-nvidia": patch
"@tongue-core/renderer-apple": patch
---

Skip transparent regions of large rounded borders in the shared GPU rasterizer. On Linux, avoid oversized textures for these layers and skip unused depth passes. On AMD, overlap drawing the next frame with submitting the previous frame to the hardware encoder.
