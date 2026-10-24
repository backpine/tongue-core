//! The native C ABI, for servers: the same renderer as the wasm build, called from Bun through
//! bun:ffi (packages/sdk/src/raster/native.ts). Unlike the wasm exports there is
//! no global state: every caller holds its own handle, so several renderers can run on several
//! threads in one process. Every name is prefixed, so nothing shadows the C library.

use crate::list::Fail;
use crate::render::Renderer;

pub struct Handle {
    renderer: Renderer,
    error: String,
}

fn with<R>(h: *mut Handle, fallback: R, f: impl FnOnce(&mut Handle) -> R) -> R {
    // SAFETY: a non-null handle comes from tongue_raster_new and is used by one thread at a time.
    match unsafe { h.as_mut() } {
        Some(h) => f(h),
        None => fallback,
    }
}

fn status(h: &mut Handle, result: Result<(), Fail>) -> i32 {
    match result {
        Ok(()) => 0,
        Err(f) => {
            h.error = f.message;
            f.code
        }
    }
}

fn input<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        return &[];
    }
    // SAFETY: the caller passes `len` readable bytes at `ptr`, alive for the call.
    unsafe { std::slice::from_raw_parts(ptr, len) }
}

fn output<'a>(ptr: *mut u8, len: usize) -> &'a mut [u8] {
    if ptr.is_null() || len == 0 {
        return &mut [];
    }
    // SAFETY: the caller passes `len` writable bytes at `ptr`, alive and unaliased for the call.
    unsafe { std::slice::from_raw_parts_mut(ptr, len) }
}

const E_HANDLE: i32 = -100;

#[no_mangle]
pub extern "C" fn tongue_raster_new() -> *mut Handle {
    Box::into_raw(Box::new(Handle { renderer: Renderer::new(), error: String::new() }))
}

/// # Safety
/// `h` comes from `tongue_raster_new` and is not used afterwards.
#[no_mangle]
pub unsafe extern "C" fn tongue_raster_drop(h: *mut Handle) {
    if !h.is_null() {
        drop(Box::from_raw(h));
    }
}

#[no_mangle]
pub extern "C" fn tongue_raster_init(h: *mut Handle, width: u32, height: u32) -> i32 {
    with(h, E_HANDLE, |h| {
        let r = h.renderer.init(width, height);
        status(h, r)
    })
}

#[no_mangle]
pub extern "C" fn tongue_raster_threads(h: *mut Handle, threads: u32) -> i32 {
    with(h, E_HANDLE, |h| {
        h.renderer.set_threads(threads as usize);
        0
    })
}

/// Banding: 0 = whole frames, -1 = bands sized to the cache, n = bands of n rows (see
/// `Renderer::set_bands`). Threads > 1 always band.
#[no_mangle]
pub extern "C" fn tongue_raster_bands(h: *mut Handle, rows: i32) -> i32 {
    with(h, E_HANDLE, |h| {
        h.renderer.set_bands(rows as i64);
        0
    })
}

#[no_mangle]
pub extern "C" fn tongue_raster_define_glyph(h: *mut Handle, font: u32, glyph: u32, ptr: *const u8, len: usize) -> i32 {
    with(h, E_HANDLE, |h| {
        let r = h.renderer.define_glyph(font, glyph, input(ptr, len));
        status(h, r)
    })
}

#[no_mangle]
pub extern "C" fn tongue_raster_has_glyph(h: *mut Handle, font: u32, glyph: u32) -> i32 {
    with(h, 0, |h| h.renderer.has_glyph(font, glyph) as i32)
}

#[no_mangle]
pub extern "C" fn tongue_raster_load_image(h: *mut Handle, id: u32, ptr: *const u8, len: usize) -> i32 {
    with(h, E_HANDLE, |h| {
        let r = h.renderer.load_image(id, input(ptr, len));
        status(h, r)
    })
}

#[no_mangle]
pub extern "C" fn tongue_raster_has_image(h: *mut Handle, id: u32) -> i32 {
    with(h, 0, |h| h.renderer.has_image(id) as i32)
}

#[no_mangle]
pub extern "C" fn tongue_raster_render(h: *mut Handle, ptr: *const u8, len: usize) -> i32 {
    with(h, E_HANDLE, |h| {
        let r = h.renderer.render(input(ptr, len));
        status(h, r)
    })
}

/// Straight-alpha RGBA8 of the last frame into `dst` (width·height·4 bytes).
#[no_mangle]
pub extern "C" fn tongue_raster_rgba8_into(h: *mut Handle, dst: *mut u8, len: usize) -> i32 {
    with(h, E_HANDLE, |h| {
        let r = h.renderer.rgba8_into(output(dst, len));
        status(h, r)
    })
}

/// BT.709 limited-range I420 of the last frame into `dst` (width·height·3/2 bytes).
#[no_mangle]
pub extern "C" fn tongue_raster_yuv420_into(h: *mut Handle, dst: *mut u8, len: usize) -> i32 {
    with(h, E_HANDLE, |h| {
        let r = h.renderer.yuv420_into(output(dst, len));
        status(h, r)
    })
}

/// Renders a display list and writes its I420 into `dst` in one call (the fused path: with
/// bands, each band is converted while it is still in cache).
#[no_mangle]
pub extern "C" fn tongue_raster_render_yuv420(h: *mut Handle, ptr: *const u8, len: usize, dst: *mut u8, dst_len: usize) -> i32 {
    with(h, E_HANDLE, |h| {
        let r = h.renderer.render_yuv420(input(ptr, len), output(dst, dst_len));
        status(h, r)
    })
}

#[no_mangle]
pub extern "C" fn tongue_raster_error_len(h: *mut Handle) -> usize {
    with(h, 0, |h| h.error.len())
}

/// Copies the last error message into `dst` (at most `len` bytes); returns the bytes written.
#[no_mangle]
pub extern "C" fn tongue_raster_error_copy(h: *mut Handle, dst: *mut u8, len: usize) -> usize {
    with(h, 0, |h| {
        let out = output(dst, len);
        let n = out.len().min(h.error.len());
        out[..n].copy_from_slice(&h.error.as_bytes()[..n]);
        n
    })
}
