//! A C ABI for Bun's FFI (packages/sdk/src/raster/gpu.ts). Prefixed names, so
//! nothing shadows the C library. One handle per process; all calls on the thread that made it.

use crate::GpuRaster;
use std::ptr::null;

pub struct Handle {
    gpu: GpuRaster,
    device_only: bool,
    #[cfg(not(target_os = "macos"))]
    yuv: Vec<u8>,
    #[cfg(not(target_os = "macos"))]
    rgba: Vec<u8>,
    error: String,
}

fn input<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        return &[];
    }
    unsafe { std::slice::from_raw_parts(ptr, len) }
}

fn handle<'a>(h: *mut Handle) -> Option<&'a mut Handle> {
    unsafe { h.as_mut() }
}

fn status(h: &mut Handle, r: Result<(), String>) -> i32 {
    match r {
        Ok(()) => 0,
        Err(e) => {
            h.error = e;
            -1
        }
    }
}

/// A new GPU raster (null when no GPU context can be made).
#[no_mangle]
#[cfg(not(target_os = "macos"))]
pub extern "C" fn tongue_gpu_create() -> *mut Handle {
    create(GpuRaster::new(), false)
}

/// Attach only to the current thread's validated hardware context. This handle
/// cannot initialize mapped readback buffers or export host frames.
#[no_mangle]
pub extern "C" fn tongue_gpu_attach() -> *mut Handle {
    #[cfg(not(target_os = "macos"))]
    { create(crate::gl::Context::current().and_then(GpuRaster::on_context), true) }
    #[cfg(target_os = "macos")]
    { create(Ok(GpuRaster::default()), true) }
}

fn create(result: Result<GpuRaster, String>, device_only: bool) -> *mut Handle {
    match result {
        Ok(gpu) => Box::into_raw(Box::new(Handle {
            gpu, device_only,
            #[cfg(not(target_os = "macos"))]
            yuv: Vec::new(),
            #[cfg(not(target_os = "macos"))]
            rgba: Vec::new(),
            error: String::new(),
        })),
        Err(e) => {
            eprintln!("tongue gpu raster: {e}");
            std::ptr::null_mut()
        }
    }
}

/// # Safety
/// `h` must come from `tongue_gpu_create` and not be used afterwards.
#[no_mangle]
pub unsafe extern "C" fn tongue_gpu_destroy(h: *mut Handle) {
    if !h.is_null() {
        drop(Box::from_raw(h));
    }
}

#[no_mangle]
pub extern "C" fn tongue_gpu_init(h: *mut Handle, width: u32, height: u32) -> i32 {
    match handle(h) {
        Some(h) => {
            #[cfg(not(target_os = "macos"))]
            let r = if h.device_only { h.gpu.init_surface(width, height) } else { h.gpu.init(width, height) };
            #[cfg(target_os = "macos")]
            let r = h.gpu.init_surface(width, height);
            status(h, r)
        }
        None => -1,
    }
}

#[no_mangle]
pub extern "C" fn tongue_gpu_define_glyph(h: *mut Handle, font: u32, glyph: u32, ptr: *const u8, len: usize) -> i32 {
    match handle(h) {
        Some(h) => {
            let r = h.gpu.define_glyph(font, glyph, input(ptr, len)).map_err(|f| f.message);
            status(h, r)
        }
        None => -1,
    }
}

#[no_mangle]
pub extern "C" fn tongue_gpu_has_glyph(h: *mut Handle, font: u32, glyph: u32) -> i32 {
    handle(h).map_or(0, |h| h.gpu.has_glyph(font, glyph) as i32)
}

#[no_mangle]
pub extern "C" fn tongue_gpu_load_image(h: *mut Handle, id: u32, ptr: *const u8, len: usize) -> i32 {
    match handle(h) {
        Some(h) => {
            let r = h.gpu.load_image(id, input(ptr, len));
            status(h, r)
        }
        None => -1,
    }
}

#[no_mangle]
pub extern "C" fn tongue_gpu_has_image(h: *mut Handle, id: u32) -> i32 {
    handle(h).map_or(0, |h| h.gpu.has_image(id) as i32)
}

#[no_mangle]
pub extern "C" fn tongue_gpu_render(h: *mut Handle, ptr: *const u8, len: usize) -> i32 {
    match handle(h) {
        Some(h) => {
            let r = h.gpu.render(input(ptr, len));
            status(h, r)
        }
        None => -1,
    }
}

/// The last frame as I420; valid until the next call on this handle. Usually this is the GPU's
/// own output buffer in mapped memory, so nothing is copied.
#[no_mangle]
#[cfg(not(target_os = "macos"))]
pub extern "C" fn tongue_gpu_yuv420(h: *mut Handle) -> *const u8 {
    match handle(h).filter(|h| !h.device_only) {
        Some(h) => {
            if let Some(frame) = h.gpu.yuv420_mapped() {
                return frame.as_ptr();
            }
            h.gpu.yuv420(&mut h.yuv);
            h.yuv.as_ptr()
        }
        None => null(),
    }
}

/// The last frame as straight-alpha RGBA8; valid until the next call on this handle.
#[no_mangle]
#[cfg(not(target_os = "macos"))]
pub extern "C" fn tongue_gpu_rgba8(h: *mut Handle) -> *const u8 {
    match handle(h).filter(|h| !h.device_only) {
        Some(h) => {
            h.gpu.rgba8(&mut h.rgba);
            h.rgba.as_ptr()
        }
        None => null(),
    }
}

#[no_mangle]
pub extern "C" fn tongue_gpu_error_ptr(h: *mut Handle) -> *const u8 {
    handle(h).map_or(null(), |h| h.error.as_ptr())
}

#[no_mangle]
pub extern "C" fn tongue_gpu_error_len(h: *mut Handle) -> usize {
    handle(h).map_or(0, |h| h.error.len())
}

#[no_mangle]
pub extern "C" fn tongue_gpu_output_texture(h: *mut Handle) -> u32 {
    handle(h).filter(|h| h.device_only).map_or(0, |h| h.gpu.composite_texture())
}

#[no_mangle]
pub extern "C" fn tongue_gpu_video_texture(h: *mut Handle, id: u32, width: u32, height: u32) -> u32 {
    handle(h).filter(|h| h.device_only).map_or(0, |h| h.gpu.video_texture(id, width, height))
}

#[no_mangle]
pub extern "C" fn tongue_gpu_release_video(h: *mut Handle, id: u32) {
    if let Some(h) = handle(h).filter(|h| h.device_only) {
        h.gpu.release_video(id);
    }
}
