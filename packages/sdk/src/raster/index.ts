// The server's rasterizers: the native CPU raster and the GPU raster, beside the wasm raster the
// engine embeds. Plain TypeScript: render workers build one by name (rasters.ts), and applications
// can drive one directly with FilmRenderer.
export { NativeRaster, nativeRasterAvailable, type NativeRasterOptions } from "./native.ts";
export { GpuRaster, gpuRasterAvailable } from "./gpu.ts";
export { rendersInto, frameBytes, type DirectRasterBackend, type PixelFormat } from "./direct.ts";
export { rasterLibraryPath, cpuRunsNativeBuild, hasRenderNode, type RasterLibraryKind } from "./library.ts";
