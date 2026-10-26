import { existsSync } from "node:fs";
import { join } from "node:path";

// Where this package's prebuilt rasterizers are. The libraries are built by
// scripts/build-rasters.ts (repo root) and loaded by @tongue-core/sdk through bun:ffi.

const lib = join(import.meta.dir, "../lib");

export interface RasterLibrary {
  /** Absolute path of the shared library. */
  readonly path: string;
  /** Whether it has been built (or installed). */
  readonly exists: boolean;
}

const libraryAt = (file: string): RasterLibrary => {
  const path = join(lib, file);
  return { path, exists: existsSync(path) };
};

/** The CPU raster, compiled for x86-64-v3 (AVX2): byte-identical to the WebAssembly raster. */
export const nativeRaster = (): RasterLibrary => libraryAt("libtongue_raster.so");

/** The GPU raster (headless EGL + GLES 3.1): within a few levels of the CPU raster. */
export const gpuRaster = (): RasterLibrary => libraryAt("libtongue_gpu_raster.so");
