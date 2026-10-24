//! Tongue's rasterizer. A display list (docs/display-list.md) goes in, pixels come out. Built for
//! wasm32 with plain numeric exports so the same binary runs in browsers, workers and Bun and
//! gives byte-identical frames in all of them.

pub mod clip;
pub mod geom;
pub mod image;
pub mod layer;
pub mod list;
pub mod math;
#[cfg(not(target_arch = "wasm32"))]
pub mod native;
pub mod output;
pub mod paint;
pub mod path;
pub mod render;
pub mod rrect;
pub mod shader;
pub mod simd;
pub mod span;
pub mod surface;

pub use render::Renderer;

use list::Fail;
use std::ptr::{addr_of_mut, null};

struct State {
    renderer: Renderer,
    error: String,
}

static mut STATE: Option<State> = None;

fn state() -> &'static mut State {
    // wasm32 is single-threaded and no export is ever re-entered, so one global is safe.
    unsafe {
        let slot = &mut *addr_of_mut!(STATE);
        slot.get_or_insert_with(|| State { renderer: Renderer::new(), error: String::new() })
    }
}

fn status(result: Result<(), Fail>) -> i32 {
    match result {
        Ok(()) => 0,
        Err(f) => {
            state().error = f.message;
            f.code
        }
    }
}

/// The bytes JS put at `ptr`.
fn input<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        return &[];
    }
    unsafe { std::slice::from_raw_parts(ptr, len) }
}

// The exports keep their plain names only in the wasm build: natively, an unmangled `free`
// would replace the C library's free() and corrupt every allocation in tests and benches.
#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buf = vec![0u8; len.max(1)].into_boxed_slice();
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr` and `len` must come from one earlier `alloc` call.
#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub unsafe extern "C" fn free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len.max(1))));
    }
}

#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn init(width: u32, height: u32) -> i32 {
    status(state().renderer.init(width, height))
}

#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn define_glyph(font: u32, glyph: u32, ptr: *const u8, len: usize) -> i32 {
    status(state().renderer.define_glyph(font, glyph, input(ptr, len)))
}

#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn has_glyph(font: u32, glyph: u32) -> i32 {
    state().renderer.has_glyph(font, glyph) as i32
}

#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn load_image(id: u32, ptr: *const u8, len: usize) -> i32 {
    status(state().renderer.load_image(id, input(ptr, len)))
}

#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn has_image(id: u32) -> i32 {
    state().renderer.has_image(id) as i32
}

#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn render(ptr: *const u8, len: usize) -> i32 {
    status(state().renderer.render(input(ptr, len)))
}

#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn error_ptr() -> *const u8 {
    state().error.as_ptr()
}

#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn error_len() -> u32 {
    state().error.len() as u32
}

#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn rgba8() -> *const u8 {
    match state().renderer.rgba8() {
        Some(b) => b.as_ptr(),
        None => {
            state().error = "call init before rgba8".into();
            null()
        }
    }
}

#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn yuv420() -> *const u8 {
    let s = state();
    match s.renderer.yuv420() {
        Ok(b) => b.as_ptr(),
        Err(f) => {
            s.error = f.message;
            null()
        }
    }
}

#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn png() -> u32 {
    let s = state();
    match s.renderer.png() {
        Ok(b) => b.len() as u32,
        Err(f) => {
            s.error = f.message;
            0
        }
    }
}

#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn png_ptr() -> *const u8 {
    state().renderer.last_png().as_ptr()
}

/// Turns per-op profiling on or off (only meaningful in builds with the `profile` feature).
#[cfg(feature = "profile")]
#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn profile(on: u32) {
    state().renderer.profile = if on != 0 { Some(render::Profile::default()) } else { None };
}

/// The last render's profile as text ("op count ms" lines); bytes at `error_ptr`.
#[cfg(feature = "profile")]
#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn profile_text() -> u32 {
    let s = state();
    let mut text = String::new();
    if let Some(p) = &s.renderer.profile {
        let mut ops = p.ops.clone();
        ops.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal));
        for (op, n, ms) in ops {
            if ms >= 0.2 {
                text.push_str(&format!("{} {}×{:.1}, ", render::op_name(op), n, ms));
            }
        }
        for (name, ms) in &p.steps {
            if *ms >= 0.2 {
                text.push_str(&format!("{{{name} {ms:.1}}} "));
            }
        }
    }
    s.error = text;
    s.error.len() as u32
}
