//! Prints what the headless GLES context offers.
#[cfg(target_os = "macos")]
fn main() { eprintln!("Use bun run verify:apple for Metal."); }

#[cfg(not(target_os = "macos"))]
fn main() {
    linux::run();
}

#[cfg(not(target_os = "macos"))]
mod linux {
use gpu_raster::gl::*;

pub fn run() {
    let ctx = match Context::headless() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    };
    println!("renderer: {}", ctx.string(RENDERER));
    println!("version:  {}", ctx.string(VERSION));
    println!("glsl:     {}", ctx.string(SHADING_LANGUAGE_VERSION));
    for ext in ["GL_EXT_color_buffer_float", "GL_EXT_float_blend", "GL_EXT_color_buffer_half_float", "GL_OES_texture_float_linear", "GL_EXT_texture_buffer", "GL_EXT_shader_framebuffer_fetch", "GL_EXT_buffer_storage", "GL_OES_EGL_image", "GL_EXT_EGL_image_storage", "GL_EXT_memory_object_fd"] {
        println!("{ext}: {}", ctx.has_extension(ext));
    }
    println!("max fragment SSBOs: {}", ctx.integer(MAX_FRAGMENT_SHADER_STORAGE_BLOCKS));
    println!("max SSBO size: {} MB", ctx.integer(MAX_SHADER_STORAGE_BLOCK_SIZE) / (1 << 20));
    println!("max texture: {}", ctx.integer(MAX_TEXTURE_SIZE));
    let egl = ctx.egl_extensions();
    for ext in ["EGL_MESA_image_dma_buf_export", "EGL_EXT_image_dma_buf_import", "EGL_EXT_image_dma_buf_import_modifiers", "EGL_KHR_gl_texture_2D_image", "EGL_ANDROID_native_fence_sync", "EGL_KHR_fence_sync"] {
        println!("{ext}: {}", egl.split(' ').any(|e| e == ext));
    }
}
}
