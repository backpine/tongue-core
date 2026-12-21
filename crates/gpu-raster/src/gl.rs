//! Hand-written bindings to the system's EGL and OpenGL ES 3.1 (Mesa via libglvnd), and a
//! headless context: no window, no X or Wayland, just the render node. On Windows the same
//! entry points come from the driver through WGL, on an OpenGL ES 3.2 context.

#![allow(non_snake_case, clippy::missing_safety_doc)]

use std::ffi::{c_char, c_void, CStr, CString};

// Linux: libGLESv2 exports every entry point. Bind them directly.
#[cfg(not(windows))]
macro_rules! gl_api {
    ($(pub fn $name:ident($($arg:ident: $ty:ty),* $(,)?) $(-> $ret:ty)?;)*) => {
        #[link(name = "GLESv2")]
        extern "C" { $(pub fn $name($($arg: $ty),*) $(-> $ret)?;)* }
    };
}

// Windows: opengl32.dll exports only OpenGL 1.1. Resolve the whole table through
// wglGetProcAddress once a context is current, and refuse to attach if any entry is missing.
#[cfg(windows)]
macro_rules! gl_api {
    ($(pub fn $name:ident($($arg:ident: $ty:ty),* $(,)?) $(-> $ret:ty)?;)*) => {
        struct Api { $($name: unsafe extern "system" fn($($ty),*) $(-> $ret)?,)* }
        static API: std::sync::OnceLock<Api> = std::sync::OnceLock::new();

        fn load_api() -> Result<(), String> {
            if API.get().is_some() {
                return Ok(());
            }
            let api = Api {
                $($name: {
                    let f = platform::proc_address(stringify!($name));
                    if f.is_null() {
                        return Err(format!("OpenGL entry point {} is missing", stringify!($name)));
                    }
                    unsafe { std::mem::transmute::<*const c_void, unsafe extern "system" fn($($ty),*) $(-> $ret)?>(f) }
                },)*
            };
            let _ = API.set(api);
            Ok(())
        }

        $(
            #[inline]
            pub unsafe fn $name($($arg: $ty),*) $(-> $ret)? {
                match API.get() {
                    Some(api) => (api.$name)($($arg),*),
                    None => panic!(concat!(stringify!($name), " called before an OpenGL context was attached")),
                }
            }
        )*
    };
}

pub type GLenum = u32;
pub type GLuint = u32;
pub type GLint = i32;
pub type GLsizei = i32;
pub type GLfloat = f32;
pub type GLbitfield = u32;
pub type GLboolean = u8;
pub type GLsizeiptr = isize;
pub type GLintptr = isize;
pub type GLsync = *const c_void;

pub const FRAGMENT_SHADER: GLenum = 0x8B30;
pub const VERTEX_SHADER: GLenum = 0x8B31;
pub const COMPILE_STATUS: GLenum = 0x8B81;
pub const LINK_STATUS: GLenum = 0x8B82;
pub const TEXTURE_2D: GLenum = 0x0DE1;
pub const RGBA8UI: GLenum = 0x8D7C;
pub const RGBA32F: GLenum = 0x8814;
pub const RGBA16F: GLenum = 0x881A;
pub const RGBA8: GLenum = 0x8058;
pub const R8: GLenum = 0x8229;
pub const RED: GLenum = 0x1903;
pub const RGBA: GLenum = 0x1908;
pub const FLOAT: GLenum = 0x1406;
pub const UNSIGNED_BYTE: GLenum = 0x1401;
pub const FRAMEBUFFER: GLenum = 0x8D40;
pub const COLOR_ATTACHMENT0: GLenum = 0x8CE0;
pub const FRAMEBUFFER_COMPLETE: GLenum = 0x8CD5;
pub const TEXTURE_MIN_FILTER: GLenum = 0x2801;
pub const TEXTURE_MAG_FILTER: GLenum = 0x2800;
pub const NEAREST: GLint = 0x2600;
pub const READ_FRAMEBUFFER: GLenum = 0x8CA8;
pub const DRAW_FRAMEBUFFER: GLenum = 0x8CA9;
pub const ZERO: GLenum = 0;
pub const SRC_ALPHA: GLenum = 0x0302;
pub const TEXTURE_WRAP_S: GLenum = 0x2802;
pub const TEXTURE_WRAP_T: GLenum = 0x2803;
pub const CLAMP_TO_EDGE: GLint = 0x812F;
pub const BLEND: GLenum = 0x0BE2;
pub const ONE: GLenum = 1;
pub const ONE_MINUS_SRC_ALPHA: GLenum = 0x0303;
pub const COLOR_BUFFER_BIT: GLbitfield = 0x4000;
pub const TRIANGLES: GLenum = 0x0004;
pub const ARRAY_BUFFER: GLenum = 0x8892;
pub const SHADER_STORAGE_BUFFER: GLenum = 0x90D2;
pub const STREAM_DRAW: GLenum = 0x88E0;
pub const STREAM_READ: GLenum = 0x88E1;
pub const PIXEL_PACK_BUFFER: GLenum = 0x88EB;
pub const MAP_READ_BIT: GLbitfield = 0x0001;
pub const PACK_ALIGNMENT: GLenum = 0x0D05;
pub const UNPACK_ALIGNMENT: GLenum = 0x0CF5;
pub const SYNC_GPU_COMMANDS_COMPLETE: GLenum = 0x9117;
pub const SYNC_FLUSH_COMMANDS_BIT: GLbitfield = 1;
pub const TIMEOUT_EXPIRED: GLenum = 0x911B;
pub const VERSION: GLenum = 0x1F02;
pub const RENDERER: GLenum = 0x1F01;
pub const EXTENSIONS: GLenum = 0x1F03;
pub const NUM_EXTENSIONS: GLenum = 0x821D;
pub const MAX_FRAGMENT_SHADER_STORAGE_BLOCKS: GLenum = 0x90DA;
pub const MAX_SHADER_STORAGE_BLOCK_SIZE: GLenum = 0x90DE;
pub const MAX_TEXTURE_SIZE: GLenum = 0x0D33;
pub const SCISSOR_TEST: GLenum = 0x0C11;
pub const TEXTURE0: GLenum = 0x84C0;
pub const SHADING_LANGUAGE_VERSION: GLenum = 0x8B8C;
pub const TEXTURE_MAX_LEVEL: GLenum = 0x813D;
pub const INT: GLenum = 0x1404;
pub const DEPTH_COMPONENT32F: GLenum = 0x8CAC;
pub const DEPTH_ATTACHMENT: GLenum = 0x8D00;
pub const DEPTH_TEST: GLenum = 0x0B71;
pub const DEPTH_BUFFER_BIT: GLbitfield = 0x0100;
pub const GREATER: GLenum = 0x0204;
pub const GEQUAL: GLenum = 0x0206;

gl_api! {
    pub fn glGetString(name: GLenum) -> *const u8;
    pub fn glGetStringi(name: GLenum, index: GLuint) -> *const u8;
    pub fn glGetIntegerv(name: GLenum, data: *mut GLint);
    pub fn glGetError() -> GLenum;
    pub fn glCreateShader(kind: GLenum) -> GLuint;
    pub fn glShaderSource(shader: GLuint, count: GLsizei, string: *const *const c_char, length: *const GLint);
    pub fn glCompileShader(shader: GLuint);
    pub fn glGetShaderiv(shader: GLuint, pname: GLenum, params: *mut GLint);
    pub fn glGetShaderInfoLog(shader: GLuint, size: GLsizei, length: *mut GLsizei, log: *mut c_char);
    pub fn glCreateProgram() -> GLuint;
    pub fn glAttachShader(program: GLuint, shader: GLuint);
    pub fn glLinkProgram(program: GLuint);
    pub fn glGetProgramiv(program: GLuint, pname: GLenum, params: *mut GLint);
    pub fn glGetProgramInfoLog(program: GLuint, size: GLsizei, length: *mut GLsizei, log: *mut c_char);
    pub fn glUseProgram(program: GLuint);
    pub fn glGetUniformLocation(program: GLuint, name: *const c_char) -> GLint;
    pub fn glUniform1i(loc: GLint, v: GLint);
    pub fn glUniform1f(loc: GLint, v: GLfloat);
    pub fn glUniform2f(loc: GLint, a: GLfloat, b: GLfloat);
    pub fn glUniform4f(loc: GLint, a: GLfloat, b: GLfloat, c: GLfloat, d: GLfloat);
    pub fn glUniform1fv(loc: GLint, count: GLsizei, v: *const GLfloat);
    pub fn glUniform4fv(loc: GLint, count: GLsizei, v: *const GLfloat);
    pub fn glUniform1iv(loc: GLint, count: GLsizei, v: *const GLint);
    pub fn glUniform2iv(loc: GLint, count: GLsizei, v: *const GLint);
    pub fn glUniform4iv(loc: GLint, count: GLsizei, v: *const GLint);
    pub fn glGenTextures(n: GLsizei, out: *mut GLuint);
    pub fn glDeleteTextures(n: GLsizei, t: *const GLuint);
    pub fn glBindTexture(target: GLenum, t: GLuint);
    pub fn glActiveTexture(unit: GLenum);
    pub fn glTexStorage2D(target: GLenum, levels: GLsizei, format: GLenum, w: GLsizei, h: GLsizei);
    pub fn glTexSubImage2D(target: GLenum, level: GLint, x: GLint, y: GLint, w: GLsizei, h: GLsizei, format: GLenum, kind: GLenum, data: *const c_void);
    pub fn glTexParameteri(target: GLenum, pname: GLenum, v: GLint);
    pub fn glGenFramebuffers(n: GLsizei, out: *mut GLuint);
    pub fn glDeleteFramebuffers(n: GLsizei, f: *const GLuint);
    pub fn glBindFramebuffer(target: GLenum, f: GLuint);
    pub fn glFramebufferTexture2D(target: GLenum, attachment: GLenum, textarget: GLenum, t: GLuint, level: GLint);
    pub fn glCheckFramebufferStatus(target: GLenum) -> GLenum;
    pub fn glViewport(x: GLint, y: GLint, w: GLsizei, h: GLsizei);
    pub fn glScissor(x: GLint, y: GLint, w: GLsizei, h: GLsizei);
    pub fn glClearColor(r: GLfloat, g: GLfloat, b: GLfloat, a: GLfloat);
    pub fn glClear(mask: GLbitfield);
    pub fn glEnable(cap: GLenum);
    pub fn glDisable(cap: GLenum);
    pub fn glBlendFunc(s: GLenum, d: GLenum);
    pub fn glBlitFramebuffer(sx0: GLint, sy0: GLint, sx1: GLint, sy1: GLint, dx0: GLint, dy0: GLint, dx1: GLint, dy1: GLint, mask: GLbitfield, filter: GLenum);
    pub fn glGenBuffers(n: GLsizei, out: *mut GLuint);
    pub fn glBindBuffer(target: GLenum, b: GLuint);
    pub fn glBindBufferBase(target: GLenum, index: GLuint, b: GLuint);
    pub fn glBufferData(target: GLenum, size: GLsizeiptr, data: *const c_void, usage: GLenum);
    pub fn glMapBufferRange(target: GLenum, offset: GLintptr, len: GLsizeiptr, access: GLbitfield) -> *mut c_void;
    pub fn glUnmapBuffer(target: GLenum) -> GLboolean;
    pub fn glGenVertexArrays(n: GLsizei, out: *mut GLuint);
    pub fn glBindVertexArray(v: GLuint);
    pub fn glVertexAttribIPointer(index: GLuint, size: GLint, kind: GLenum, stride: GLsizei, ptr: *const c_void);
    pub fn glEnableVertexAttribArray(index: GLuint);
    pub fn glDisableVertexAttribArray(index: GLuint);
    pub fn glVertexAttribDivisor(index: GLuint, divisor: GLuint);
    pub fn glDrawArraysInstanced(mode: GLenum, first: GLint, count: GLsizei, instances: GLsizei);
    pub fn glReadPixels(x: GLint, y: GLint, w: GLsizei, h: GLsizei, format: GLenum, kind: GLenum, data: *mut c_void);
    pub fn glPixelStorei(pname: GLenum, v: GLint);
    pub fn glFenceSync(cond: GLenum, flags: GLbitfield) -> GLsync;
    pub fn glClientWaitSync(sync: GLsync, flags: GLbitfield, timeout: u64) -> GLenum;
    pub fn glDeleteSync(sync: GLsync);
    pub fn glFinish();
    pub fn glDispatchCompute(x: GLuint, y: GLuint, z: GLuint);
    pub fn glMemoryBarrier(barriers: GLbitfield);
    pub fn glDepthFunc(func: GLenum);
    pub fn glDepthMask(flag: GLboolean);
    pub fn glColorMask(r: GLboolean, g: GLboolean, b: GLboolean, a: GLboolean);
    pub fn glClearDepthf(d: GLfloat);
    pub fn glFlush();
}

pub const COMPUTE_SHADER: GLenum = 0x91B9;
pub const CLIENT_MAPPED_BUFFER_BARRIER_BIT: GLbitfield = 0x4000;
pub const MAP_PERSISTENT_BIT: GLbitfield = 0x0040;
pub const MAP_COHERENT_BIT: GLbitfield = 0x0080;
pub const CLIENT_STORAGE_BIT: GLbitfield = 0x0200;
pub type BufferStorage = unsafe extern "system" fn(target: GLenum, size: GLsizeiptr, data: *const c_void, flags: GLbitfield);

pub use platform::{proc_address, Context};


#[cfg(not(windows))]
mod platform {
    use super::*;

    pub type EGLDisplay = *mut c_void;
    pub type EGLContext = *mut c_void;
    pub type EGLConfig = *mut c_void;
    pub type EGLint = i32;

    const EGL_PLATFORM_SURFACELESS_MESA: u32 = 0x31DD;
    const EGL_OPENGL_ES_API: u32 = 0x30A0;
    const EGL_CONTEXT_MAJOR_VERSION: EGLint = 0x3098;
    const EGL_CONTEXT_MINOR_VERSION: EGLint = 0x30FB;
    const EGL_NONE: EGLint = 0x3038;
    const EGL_RENDERABLE_TYPE: EGLint = 0x3040;
    const EGL_OPENGL_ES3_BIT: EGLint = 0x40;
    const EGL_SURFACE_TYPE: EGLint = 0x3033;

    #[link(name = "EGL")]
    extern "C" {
        fn eglGetProcAddress(name: *const c_char) -> *const c_void;
        fn eglInitialize(dpy: EGLDisplay, major: *mut EGLint, minor: *mut EGLint) -> u32;
        fn eglBindAPI(api: u32) -> u32;
        fn eglChooseConfig(dpy: EGLDisplay, attrs: *const EGLint, configs: *mut EGLConfig, size: EGLint, n: *mut EGLint) -> u32;
        fn eglCreateContext(dpy: EGLDisplay, config: EGLConfig, share: EGLContext, attrs: *const EGLint) -> EGLContext;
        fn eglMakeCurrent(dpy: EGLDisplay, draw: *mut c_void, read: *mut c_void, ctx: EGLContext) -> u32;
        fn eglGetCurrentContext() -> EGLContext;
        fn eglGetCurrentDisplay() -> EGLDisplay;
        fn eglGetError() -> EGLint;
        fn eglQueryString(dpy: EGLDisplay, name: EGLint) -> *const c_char;
    }

    /// An extension entry point (null when the driver lacks it).
    pub fn proc_address(name: &str) -> *const c_void {
        match CString::new(name) {
            Ok(c) => unsafe { eglGetProcAddress(c.as_ptr()) },
            Err(_) => std::ptr::null(),
        }
    }

    type GetPlatformDisplay = unsafe extern "C" fn(platform: u32, native: *mut c_void, attrs: *const isize) -> EGLDisplay;

    /// A current GLES 3.1 context on the default render node, with no surface.
    pub struct Context {
        _display: EGLDisplay,
        _context: EGLContext,
    }

    impl Context {
        /// Borrow the current context for the lifetime of a device-owned raster.
        pub(crate) fn current() -> Result<Context, String> {
            let (display, context) = unsafe { (eglGetCurrentDisplay(), eglGetCurrentContext()) };
            if display.is_null() || context.is_null() {
                return Err("no current EGL context".into());
            }
            Ok(Context { _display: display, _context: context })
        }

        pub fn headless() -> Result<Context, String> {
            unsafe {
                let name = CString::new("eglGetPlatformDisplay").map_err(|e| e.to_string())?;
                let f = eglGetProcAddress(name.as_ptr());
                if f.is_null() {
                    return Err("eglGetPlatformDisplay is missing".into());
                }
                let get_display: GetPlatformDisplay = std::mem::transmute(f);
                let dpy = get_display(EGL_PLATFORM_SURFACELESS_MESA, std::ptr::null_mut(), std::ptr::null());
                if dpy.is_null() {
                    return Err(format!("no surfaceless EGL display (error {:#x})", eglGetError()));
                }
                let (mut major, mut minor) = (0, 0);
                if eglInitialize(dpy, &mut major, &mut minor) == 0 {
                    return Err(format!("eglInitialize failed ({:#x})", eglGetError()));
                }
                if eglBindAPI(EGL_OPENGL_ES_API) == 0 {
                    return Err("eglBindAPI(GLES) failed".into());
                }
                let attrs = [EGL_RENDERABLE_TYPE, EGL_OPENGL_ES3_BIT, EGL_SURFACE_TYPE, 0, EGL_NONE];
                let mut config: EGLConfig = std::ptr::null_mut();
                let mut n = 0;
                if eglChooseConfig(dpy, attrs.as_ptr(), &mut config, 1, &mut n) == 0 || n < 1 {
                    return Err(format!("no GLES 3 config ({:#x})", eglGetError()));
                }
                let ctx_attrs = [EGL_CONTEXT_MAJOR_VERSION, 3, EGL_CONTEXT_MINOR_VERSION, 1, EGL_NONE];
                let ctx = eglCreateContext(dpy, config, std::ptr::null_mut(), ctx_attrs.as_ptr());
                if ctx.is_null() {
                    return Err(format!("eglCreateContext failed ({:#x})", eglGetError()));
                }
                if eglMakeCurrent(dpy, std::ptr::null_mut(), std::ptr::null_mut(), ctx) == 0 {
                    return Err(format!("eglMakeCurrent failed ({:#x})", eglGetError()));
                }
                Ok(Context { _display: dpy, _context: ctx })
            }
        }

        /// The display's EGL extensions.
        pub fn egl_extensions(&self) -> String {
            unsafe {
                let p = eglQueryString(self._display, 0x3055);
                if p.is_null() {
                    return String::new();
                }
                CStr::from_ptr(p).to_string_lossy().into_owned()
            }
        }
    }
}

// Windows: OpenGL ES 3.2 through WGL_EXT_create_context_es2_profile on a hidden window.
// NVIDIA Optimus otherwise gives the integrated GPU to processes such as bun.exe;
// SHIM_MCCOMPAT, set before opengl32.dll loads, asks for the high-performance GPU.
#[cfg(windows)]
mod platform {
    use super::*;

    type Hmodule = *mut c_void;
    type Hwnd = *mut c_void;
    type Hdc = *mut c_void;
    type Hglrc = *mut c_void;

    #[repr(C)]
    struct WndClassA {
        style: u32,
        proc_: unsafe extern "system" fn(Hwnd, u32, usize, isize) -> isize,
        cls_extra: i32,
        wnd_extra: i32,
        instance: Hmodule,
        icon: *mut c_void,
        cursor: *mut c_void,
        background: *mut c_void,
        menu: *const c_char,
        name: *const c_char,
    }

    #[repr(C)]
    struct PixelFormat {
        size: u16, version: u16, flags: u32, pixel_type: u8, color_bits: u8,
        red_bits: u8, red_shift: u8, green_bits: u8, green_shift: u8, blue_bits: u8, blue_shift: u8,
        alpha_bits: u8, alpha_shift: u8, accum_bits: u8, accum_red: u8, accum_green: u8, accum_blue: u8,
        accum_alpha: u8, depth_bits: u8, stencil_bits: u8, aux_buffers: u8, layer_type: u8, reserved: u8,
        layer_mask: u32, visible_mask: u32, damage_mask: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LoadLibraryA(name: *const c_char) -> Hmodule;
        fn GetModuleHandleA(name: *const c_char) -> Hmodule;
        fn GetProcAddress(module: Hmodule, name: *const c_char) -> *const c_void;
        fn SetEnvironmentVariableA(name: *const c_char, value: *const c_char) -> i32;
    }
    #[link(name = "user32")]
    extern "system" {
        fn RegisterClassA(class: *const WndClassA) -> u16;
        fn CreateWindowExA(ex: u32, class: *const c_char, title: *const c_char, style: u32, x: i32, y: i32,
            w: i32, h: i32, parent: Hwnd, menu: *mut c_void, instance: Hmodule, param: *mut c_void) -> Hwnd;
        fn DefWindowProcA(w: Hwnd, msg: u32, wp: usize, lp: isize) -> isize;
        fn GetDC(w: Hwnd) -> Hdc;
    }
    #[link(name = "gdi32")]
    extern "system" {
        fn ChoosePixelFormat(dc: Hdc, pfd: *const PixelFormat) -> i32;
        fn SetPixelFormat(dc: Hdc, format: i32, pfd: *const PixelFormat) -> i32;
    }

    type CreateContext = unsafe extern "system" fn(Hdc) -> Hglrc;
    type MakeCurrent = unsafe extern "system" fn(Hdc, Hglrc) -> i32;
    type GetCurrent = unsafe extern "system" fn() -> *mut c_void;
    type GetProc = unsafe extern "system" fn(*const c_char) -> *const c_void;
    type CreateAttribs = unsafe extern "system" fn(Hdc, Hglrc, *const i32) -> Hglrc;

    fn opengl32() -> Hmodule {
        unsafe {
            let loaded = GetModuleHandleA(c"opengl32.dll".as_ptr());
            if !loaded.is_null() {
                return loaded;
            }
            SetEnvironmentVariableA(c"SHIM_MCCOMPAT".as_ptr(), c"0x800000001".as_ptr());
            LoadLibraryA(c"opengl32.dll".as_ptr())
        }
    }

    fn export(name: &CStr) -> *const c_void {
        let module = opengl32();
        if module.is_null() {
            return std::ptr::null();
        }
        unsafe { GetProcAddress(module, name.as_ptr()) }
    }

    /// An entry point from the current context's driver, or opengl32.dll for OpenGL 1.1.
    pub fn proc_address(name: &str) -> *const c_void {
        let Ok(c) = CString::new(name) else { return std::ptr::null() };
        let wgl = export(c"wglGetProcAddress");
        if !wgl.is_null() {
            let get: GetProc = unsafe { std::mem::transmute(wgl) };
            let f = unsafe { get(c.as_ptr()) };
            // Some drivers return small sentinels instead of null for unknown names.
            if !matches!(f as isize, -1 | 0 | 1 | 2 | 3) {
                return f;
            }
        }
        export(&c)
    }

    unsafe extern "system" fn window_proc(w: Hwnd, msg: u32, wp: usize, lp: isize) -> isize {
        DefWindowProcA(w, msg, wp, lp)
    }

    /// A current OpenGL ES 3.2 context.
    pub struct Context {
        _dc: *mut c_void,
        _context: *mut c_void,
    }

    impl Context {
        /// Borrow the current context for the lifetime of a device-owned raster.
        pub(crate) fn current() -> Result<Context, String> {
            let (get_context, get_dc) = (export(c"wglGetCurrentContext"), export(c"wglGetCurrentDC"));
            if get_context.is_null() || get_dc.is_null() {
                return Err("opengl32.dll is unavailable".into());
            }
            let (context, dc) = unsafe {
                let get_context: GetCurrent = std::mem::transmute(get_context);
                let get_dc: GetCurrent = std::mem::transmute(get_dc);
                (get_context(), get_dc())
            };
            if context.is_null() || dc.is_null() {
                return Err("no current WGL context".into());
            }
            super::load_api()?;
            Ok(Context { _dc: dc, _context: context })
        }

        pub fn headless() -> Result<Context, String> {
            const WGL_CONTEXT_MAJOR_VERSION_ARB: i32 = 0x2091;
            const WGL_CONTEXT_MINOR_VERSION_ARB: i32 = 0x2092;
            const WGL_CONTEXT_PROFILE_MASK_ARB: i32 = 0x9126;
            const WGL_CONTEXT_ES2_PROFILE_BIT_EXT: i32 = 0x0004;
            unsafe {
                let create = export(c"wglCreateContext");
                let make = export(c"wglMakeCurrent");
                if create.is_null() || make.is_null() {
                    return Err("opengl32.dll is unavailable".into());
                }
                let create: CreateContext = std::mem::transmute(create);
                let make: MakeCurrent = std::mem::transmute(make);
                let instance = GetModuleHandleA(std::ptr::null());
                let class = WndClassA {
                    style: 0x20, proc_: window_proc, cls_extra: 0, wnd_extra: 0, instance,
                    icon: std::ptr::null_mut(), cursor: std::ptr::null_mut(), background: std::ptr::null_mut(),
                    menu: std::ptr::null(), name: c"tongue-gpu-raster".as_ptr(),
                };
                RegisterClassA(&class);
                let window = CreateWindowExA(0, class.name, class.name, 0, 0, 0, 1, 1,
                    std::ptr::null_mut(), std::ptr::null_mut(), instance, std::ptr::null_mut());
                if window.is_null() {
                    return Err("cannot create the hidden OpenGL window".into());
                }
                let dc = GetDC(window);
                let pfd = PixelFormat {
                    size: std::mem::size_of::<PixelFormat>() as u16, version: 1, flags: 0x20 | 0x04,
                    pixel_type: 0, color_bits: 32, red_bits: 0, red_shift: 0, green_bits: 0, green_shift: 0,
                    blue_bits: 0, blue_shift: 0, alpha_bits: 8, alpha_shift: 0, accum_bits: 0, accum_red: 0,
                    accum_green: 0, accum_blue: 0, accum_alpha: 0, depth_bits: 0, stencil_bits: 0,
                    aux_buffers: 0, layer_type: 0, reserved: 0, layer_mask: 0, visible_mask: 0, damage_mask: 0,
                };
                let format = ChoosePixelFormat(dc, &pfd);
                if format == 0 || SetPixelFormat(dc, format, &pfd) == 0 {
                    return Err("no OpenGL pixel format".into());
                }
                let legacy = create(dc);
                if legacy.is_null() || make(dc, legacy) == 0 {
                    return Err("cannot create a WGL context".into());
                }
                let attribs = proc_address("wglCreateContextAttribsARB");
                if attribs.is_null() {
                    return Err("WGL_ARB_create_context is missing".into());
                }
                let attribs: CreateAttribs = std::mem::transmute(attribs);
                let attrs = [WGL_CONTEXT_MAJOR_VERSION_ARB, 3, WGL_CONTEXT_MINOR_VERSION_ARB, 2,
                    WGL_CONTEXT_PROFILE_MASK_ARB, WGL_CONTEXT_ES2_PROFILE_BIT_EXT, 0];
                let context = attribs(dc, std::ptr::null_mut(), attrs.as_ptr());
                if context.is_null() || make(dc, context) == 0 {
                    return Err("no OpenGL ES 3.2 context (WGL_EXT_create_context_es2_profile)".into());
                }
                super::load_api()?;
                Ok(Context { _dc: dc, _context: context })
            }
        }

        /// EGL is not used on Windows.
        pub fn egl_extensions(&self) -> String {
            String::new()
        }
    }
}

impl Context {
    pub fn string(&self, name: GLenum) -> String {
        unsafe {
            let p = glGetString(name);
            if p.is_null() {
                return String::new();
            }
            CStr::from_ptr(p.cast()).to_string_lossy().into_owned()
        }
    }

    pub fn has_extension(&self, ext: &str) -> bool {
        unsafe {
            let mut n = 0;
            glGetIntegerv(NUM_EXTENSIONS, &mut n);
            (0..n.max(0) as u32).any(|i| {
                let p = glGetStringi(EXTENSIONS, i);
                !p.is_null() && CStr::from_ptr(p.cast()).to_bytes() == ext.as_bytes()
            })
        }
    }

    pub fn integer(&self, name: GLenum) -> i32 {
        let mut v = 0;
        unsafe { glGetIntegerv(name, &mut v) };
        v
    }
}

fn compile(kind: GLenum, source: &str) -> Result<GLuint, String> {
    unsafe {
        let shader = glCreateShader(kind);
        let src = CString::new(source).map_err(|e| e.to_string())?;
        let ptr = src.as_ptr();
        glShaderSource(shader, 1, &ptr, std::ptr::null());
        glCompileShader(shader);
        let mut ok = 0;
        glGetShaderiv(shader, COMPILE_STATUS, &mut ok);
        if ok == 0 {
            let mut log = vec![0u8; 8192];
            let mut len = 0;
            glGetShaderInfoLog(shader, log.len() as i32, &mut len, log.as_mut_ptr().cast());
            return Err(String::from_utf8_lossy(&log[..len.max(0) as usize]).into_owned());
        }
        Ok(shader)
    }
}

/// A linked program with its uniform locations looked up by name on demand.
pub struct Program {
    pub id: GLuint,
}

impl Program {
    pub fn compute(source: &str) -> Result<Program, String> {
        let cs = compile(COMPUTE_SHADER, source).map_err(|e| format!("compute shader: {e}"))?;
        unsafe {
            let p = glCreateProgram();
            glAttachShader(p, cs);
            glLinkProgram(p);
            let mut ok = 0;
            glGetProgramiv(p, LINK_STATUS, &mut ok);
            if ok == 0 {
                let mut log = vec![0u8; 8192];
                let mut len = 0;
                glGetProgramInfoLog(p, log.len() as i32, &mut len, log.as_mut_ptr().cast());
                return Err(format!("link: {}", String::from_utf8_lossy(&log[..len.max(0) as usize])));
            }
            Ok(Program { id: p })
        }
    }

    pub fn new(vertex: &str, fragment: &str) -> Result<Program, String> {
        let vs = compile(VERTEX_SHADER, vertex).map_err(|e| format!("vertex shader: {e}"))?;
        let fs = compile(FRAGMENT_SHADER, fragment).map_err(|e| format!("fragment shader: {e}"))?;
        unsafe {
            let p = glCreateProgram();
            glAttachShader(p, vs);
            glAttachShader(p, fs);
            glLinkProgram(p);
            let mut ok = 0;
            glGetProgramiv(p, LINK_STATUS, &mut ok);
            if ok == 0 {
                let mut log = vec![0u8; 8192];
                let mut len = 0;
                glGetProgramInfoLog(p, log.len() as i32, &mut len, log.as_mut_ptr().cast());
                return Err(format!("link: {}", String::from_utf8_lossy(&log[..len.max(0) as usize])));
            }
            Ok(Program { id: p })
        }
    }

    pub fn loc(&self, name: &str) -> GLint {
        match CString::new(name) {
            Ok(c) => unsafe { glGetUniformLocation(self.id, c.as_ptr()) },
            Err(_) => -1,
        }
    }
}
