// Only the isolated worker loads libraries. The build checker reads the symbol names.
import { dlopen, FFIType, type FFIFunction } from "bun:ffi";
import { join } from "node:path";

const { ptr, u32, i32, f64, u64 } = FFIType;

// Retain argument tuples for Bun and expose the same names to the build checker.
function bindings<const F extends Record<string, FFIFunction>>(functions: F) {
  return { names: Object.keys(functions), load: (file: string) => dlopen(file, functions).symbols };
}

const driver = bindings({
  gpu_protocol: { args: [], returns: i32 },
  gpu_open: { args: [ptr, u32], returns: ptr },
  gpu_driver: { args: [ptr], returns: ptr },
  gpu_error: { args: [], returns: ptr },
  gpu_close: { args: [ptr], returns: FFIType.void },
  gpu_metrics: { args: [ptr, ptr, u32], returns: i32 },
  gpu_encode_limits: { args: [ptr, i32, ptr], returns: i32 },
  gpu_preview_rate: { args: [ptr, ptr, i32, i32, i32, i32, ptr, u64, ptr, i32, i32, i32], returns: i32 },
  decoder_open: { args: [ptr, ptr, i32, i32, f64, i32], returns: ptr },
  decoder_draw: { args: [ptr, i32, u32, ptr, u32], returns: i32 },
  decoder_close: { args: [ptr], returns: FFIType.void },
  encoder_open_rate: { args: [ptr, ptr, i32, i32, i32, i32, i32, i32], returns: ptr },
  encoder_write: { args: [ptr, u32], returns: i32 },
  encoder_finish: { args: [ptr], returns: i32 },
  encoder_close: { args: [ptr], returns: FFIType.void },
});

const raster = bindings({
  tongue_gpu_attach: { args: [], returns: ptr },
  tongue_gpu_destroy: { args: [ptr], returns: FFIType.void },
  tongue_gpu_init: { args: [ptr, u32, u32], returns: i32 },
  tongue_gpu_define_glyph: { args: [ptr, u32, u32, ptr, u64], returns: i32 },
  tongue_gpu_has_glyph: { args: [ptr, u32, u32], returns: i32 },
  tongue_gpu_load_image: { args: [ptr, u32, ptr, u64], returns: i32 },
  tongue_gpu_has_image: { args: [ptr, u32], returns: i32 },
  tongue_gpu_render: { args: [ptr, ptr, u64], returns: i32 },
  tongue_gpu_release_video: { args: [ptr, u32], returns: FFIType.void },
  tongue_gpu_video_texture: { args: [ptr, u32, u32, u32], returns: u32 },
  tongue_gpu_output_texture: { args: [ptr], returns: u32 },
  tongue_gpu_error_ptr: { args: [ptr], returns: ptr },
  tongue_gpu_error_len: { args: [ptr], returns: u64 },
});

// Resolve extensions only for a manifest that advertises the sized capabilities ABI.
const capabilities = bindings({
  gpu_capabilities: { args: [ptr, i32, ptr, u32, u32], returns: i32 },
});

const softwareCounters = bindings({
  gpu_software_video: { args: [ptr, ptr, u32], returns: i32 },
});

const timer = bindings({
  gpu_timing_begin: { args: [], returns: i32 },
  gpu_timing_draw: { args: [i32], returns: FFIType.void },
  gpu_timing_end: { args: [ptr, u32], returns: i32 },
});

export const loadDriver = driver.load;
export const loadCapabilities = capabilities.load;
export const loadSoftwareCounters = softwareCounters.load;
export const loadTimer = timer.load;
export function loadRaster(bin: string, file: string) {
  return raster.load(join(bin, file));
}

// Windows has no rpath. Load each DLL so that its imports resolve from its own
// directory (LOAD_WITH_ALTERED_SEARCH_PATH); later dlopen calls reuse the loaded module.
export function preloadDependencies(bin: string, libraries: readonly string[]) {
  if (process.platform !== "win32") return;
  const kernel = dlopen("kernel32.dll", { LoadLibraryExW: { args: [ptr, ptr, u32], returns: ptr } });
  for (const file of libraries.filter(name => name.endsWith(".dll")).reverse()) {
    if (!kernel.symbols.LoadLibraryExW(Buffer.from(join(bin, file) + "\0", "utf16le"), null, 0x8))
      throw new Error("Cannot load " + file + " or a library it needs");
  }
}

export const symbols = {
  driver: driver.names, raster: raster.names, capabilities: capabilities.names,
  software: softwareCounters.names, timer: timer.names,
};
