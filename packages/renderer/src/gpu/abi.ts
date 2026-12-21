// Loaded only in the isolated GPU worker. Handles never cross a process or thread boundary.
import { dlopen, FFIType } from "bun:ffi";
import { join } from "node:path";

const { ptr, u32, i32, f64, u64 } = FFIType;
export function loadDriver(file: string) {
  const device = dlopen(file, {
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
  return device.symbols;
}

export function loadRaster(bin: string, apple = false) {
  return dlopen(join(bin, apple ? "libtongue_apple.dylib" : "libgpu_raster.so"), {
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
  }).symbols;
}

// Resolve extensions only for a manifest that advertises the sized capabilities ABI.
export function loadCapabilities(file: string) {
  return dlopen(file, {
    gpu_capabilities: { args: [ptr, i32, ptr, u32, u32], returns: i32 },
  }).symbols;
}

export function loadSoftwareCounters(file: string) {
  return dlopen(file, {
    gpu_software_video: { args: [ptr, ptr, u32], returns: i32 },
  }).symbols;
}

export function loadTimer(file: string) {
  return dlopen(file, {
    gpu_timing_begin: { args: [], returns: i32 },
    gpu_timing_draw: { args: [i32], returns: FFIType.void },
    gpu_timing_end: { args: [ptr, u32], returns: i32 },
  }).symbols;
}
