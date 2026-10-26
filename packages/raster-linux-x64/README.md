# @tongue-core/raster-linux-x64

Prebuilt rasterizers for Linux x64, installed as an optional dependency of `@tongue-core/sdk` (the way
esbuild ships its binaries). Other platforms fall back to the WebAssembly raster embedded in
`@tongue-core/engine`.

| Library | What it is |
|---|---|
| `lib/libtongue_raster.so` | `crates/raster` compiled for x86-64-v3 (AVX2). Byte-identical to the WebAssembly raster. |
| `lib/libtongue_gpu_raster.so` | `crates/gpu-raster`: headless EGL + OpenGL ES 3.1 on a DRM render node. Within a few levels of the CPU raster; opt-in. Needs libEGL, libGLESv2 and a GPU. |

```ts
import { nativeRaster, gpuRaster } from "@tongue-core/raster-linux-x64";
nativeRaster(); // { path: "/…/lib/libtongue_raster.so", exists: true }
```

Build them with `bun scripts/build-rasters.ts` from the repo root (`--no-wasm`, `--no-native`,
`--no-gpu` to skip parts). The SDK can also be pointed at other builds with `TONGUE_NATIVE_RASTER`
and `TONGUE_GPU_RASTER`.
