---
"@tongue-core/renderer": minor
"@tongue-core/cli": patch
---

Select NVIDIA automatically on Linux x64. `--renderer auto`, the native install's default, now tries AMD, then NVIDIA, then software, so a machine whose only supported GPU is NVIDIA uses it without `--renderer nvidia`. A machine with both keeps using AMD. If the NVIDIA GPU is absent, fails qualification or has no package, selection falls back to software as before, and the fallback reason covers both vendors. `--hardware-decode`, `--raster gpu` and `--qp` without a vendor follow the same order and still never use software. Renderer, device and encoder pins are unchanged, as are Windows and macOS.
