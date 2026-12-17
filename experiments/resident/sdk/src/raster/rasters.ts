import { Raster, type RasterBackend } from "@tongue-core/engine";
import { GpuRaster, gpuRasterAvailable } from "./gpu.ts";
import { NativeRaster, nativeRasterAvailable } from "./native.ts";

// The rasters a render can draw with, by name. Render workers are separate processes, so the
// coordinator settles on a name and each worker builds its own raster from here.

export type RasterName = "native" | "wasm" | "gpu";
export const RASTER_NAMES: ReadonlyArray<RasterName> = ["native", "wasm", "gpu"];
export const isRasterName = (v: string): v is RasterName => RASTER_NAMES.some((n) => n === v);

export interface RasterPlugin {
  readonly name: RasterName;
  readonly summary: string;
  /** Byte-identical to the wasm raster (the browser player's). */
  readonly exact: boolean;
  /** Most render workers worth running with it, when it shares one device. */
  readonly maxWorkers: number | null;
  /** What it needs to be available: said when it isn't. */
  readonly needs: string;
  available(): boolean;
  create(): Promise<RasterBackend>;
}

export const RASTERS: ReadonlyArray<RasterPlugin> = [
  {
    name: "native", exact: true, maxWorkers: null,
    summary: "the Rust raster compiled for this CPU (x86-64-v3), in cache-sized bands; 2–3× the wasm raster",
    needs: "Linux on an x86-64-v3 CPU (AVX2) with @tongue-core/raster-linux-x64 installed, or TONGUE_NATIVE_RASTER set to the library",
    available: nativeRasterAvailable,
    // One thread per raster: a render already runs a worker per core.
    create: () => NativeRaster.create({ threads: 1 }),
  },
  {
    name: "wasm", exact: true, maxWorkers: null,
    summary: "the embedded WebAssembly raster the browser player uses; runs anywhere",
    needs: "nothing",
    available: () => true,
    create: () => Raster.create(),
  },
  {
    name: "gpu", exact: false, maxWorkers: 4,
    summary: "headless EGL + GLES 3.1 on the GPU; within a few levels of the CPU rasters, not byte-identical",
    needs: "Linux with a GPU render node (/dev/dri/renderD*) and @tongue-core/raster-linux-x64 installed, or TONGUE_GPU_RASTER set to the library",
    available: gpuRasterAvailable,
    create: () => GpuRaster.create(),
  },
];

export const rasterPlugin = (name: RasterName): RasterPlugin => {
  const plugin = RASTERS.find((r) => r.name === name);
  if (!plugin) throw new Error(`Unknown raster "${name}".`);
  return plugin;
};

/** "auto": the fastest raster here that is byte-identical to the player's. The GPU raster is never automatic. */
export const autoRaster = (): RasterPlugin => RASTERS.find((r) => r.exact && r.available()) ?? rasterPlugin("wasm");
