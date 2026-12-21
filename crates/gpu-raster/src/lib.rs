//! Tongue's display list (docs/display-list.md) rasterized on the GPU through
//! headless EGL and OpenGL ES 3.1, with no crates. Coverage, paint and compositing follow
//! crates/raster op for op, so the frames come out within a few levels of the CPU's.

mod border;
pub mod ffi;
#[cfg(not(target_os = "macos"))]
pub mod gl;
pub mod render;
pub mod shaders;

pub use render::GpuRaster;
