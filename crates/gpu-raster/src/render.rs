//! The GPU renderer. A display list is decoded and turned, on the CPU, into one instance per
//! drawn thing (a rect, a shadow, a glyph, an image, a layer composite) with its parameters,
//! plus a list of commands (clear, draw a run of instances, blur, release). Everything is then
//! uploaded once and replayed: one instanced draw per run of instances that share a target and
//! a texture. Pixels follow crates/raster: the same coverage functions, premultiplied
//! source-over (fixed-function blending, ONE / ONE_MINUS_SRC_ALPHA, in RGBA32F), the same layer
//! rules (half resolution when blurred, Gaussian up to σ 3 and three boxes above).

use std::collections::HashMap;

use raster::geom::{Affine, Homography, IRect};
use raster::image::Image;
use raster::layer::{reach, Blend, Effects};
use raster::list::*;
use raster::paint::Paint;
use raster::path::{self, Seg, Verb};
use raster::rrect::RRect;

#[cfg(not(target_os = "macos"))]
use crate::gl::*;
#[cfg(not(target_os = "macos"))]
use crate::shaders;
#[cfg(target_os = "macos")]
include!("metal.rs");

/// What one decoded op asks for (the same decoding as crates/raster/src/render.rs).
enum Op {
    Transform(Affine),
    FillRRect { rect: [f32; 4], radii: [f32; 4], paint: Paint },
    StrokeRRect { rect: [f32; 4], radii: [f32; 4], width: f32, paint: Paint },
    Shadow { rect: [f32; 4], radius: f32, sigma: f32, color: [f32; 4] },
    FillPath { even_odd: bool, paint: Paint, verbs: Vec<Verb> },
    Glyphs { font: u32, size: f32, color: [f32; 4], run: Vec<(u32, f32, f32)> },
    Image { id: u32, src: [f32; 4], dst: [f32; 4], radius: f32, opacity: f32 },
    PushClip { rect: [f32; 4], radius: f32 },
    PopClip,
    PushLayer { rect: [f32; 4], effects: Effects },
    PopLayer { projective: Option<Homography> },
    PopMask { invert: bool },
}

fn decode(r: &mut Reader) -> Result<Vec<Op>, Fail> {
    let mut ops = Vec::new();
    loop {
        let at = r.offset();
        let op = r.u32()?;
        let f4 = |r: &mut Reader| -> Result<[f32; 4], Fail> { Ok([r.f32()?, r.f32()?, r.f32()?, r.f32()?]) };
        ops.push(match op {
            OP_END => break,
            OP_TRANSFORM => Op::Transform(Affine { a: r.f32()?, b: r.f32()?, c: r.f32()?, d: r.f32()?, e: r.f32()?, f: r.f32()? }),
            OP_FILL_RRECT => {
                let rect = f4(r)?;
                let radii = f4(r)?;
                Op::FillRRect { rect, radii, paint: r.paint()? }
            }
            OP_STROKE_RRECT => {
                let rect = f4(r)?;
                let radii = f4(r)?;
                let width = r.f32()?;
                Op::StrokeRRect { rect, radii, width, paint: r.paint()? }
            }
            OP_SHADOW_RRECT => {
                let rect = f4(r)?;
                let (radius, sigma) = (r.f32()?, r.f32()?);
                Op::Shadow { rect, radius, sigma, color: r.color()? }
            }
            OP_FILL_PATH => {
                let rule = r.u32()?;
                let paint = r.paint()?;
                Op::FillPath { even_odd: rule == 1, paint, verbs: r.verbs()? }
            }
            OP_GLYPHS => {
                let font = r.u32()?;
                let size = r.f32()?;
                let color = r.color()?;
                let n = r.glyph_count()?;
                let mut run = Vec::with_capacity(n.min(65536) as usize);
                for _ in 0..n {
                    run.push((r.u32()?, r.f32()?, r.f32()?));
                }
                Op::Glyphs { font, size, color, run }
            }
            OP_IMAGE => {
                let id = r.u32()?;
                let src = f4(r)?;
                let dst = f4(r)?;
                Op::Image { id, src, dst, radius: r.f32()?, opacity: r.f32()? }
            }
            OP_PUSH_CLIP => {
                let rect = f4(r)?;
                Op::PushClip { rect, radius: r.f32()? }
            }
            OP_POP_CLIP => Op::PopClip,
            OP_PUSH_LAYER => {
                let rect = f4(r)?;
                let (opacity, brightness, saturate, blur) = (r.f32()?, r.f32()?, r.f32()?, r.f32()?);
                let (contrast, hue_cos, hue_sin) = (r.f32()?, r.f32()?, r.f32()?);
                let mode = r.u32()?;
                let blend = Blend::from_u32(mode).ok_or_else(|| Fail::new(E_VALUE, format!("unknown blend mode {mode} at byte {at}")))?;
                Op::PushLayer { rect, effects: Effects { opacity, brightness, saturate, blur, contrast, hue_cos, hue_sin, blend } }
            }
            OP_POP_LAYER => {
                let projective = match r.u32()? {
                    0 => None,
                    _ => {
                        let mut m = [0.0f32; 9];
                        for v in &mut m {
                            *v = r.f32()?;
                        }
                        Some(Homography { m })
                    }
                };
                Op::PopLayer { projective }
            }
            OP_POP_MASK => {
                let flag = r.u32()?;
                if flag > 1 {
                    return Err(Fail::new(E_VALUE, format!("POP_MASK flag {flag} at byte {at}")));
                }
                Op::PopMask { invert: flag == 1 }
            }
            _ => return Err(Fail::new(E_OPCODE, format!("unknown opcode {op} at byte {at}"))),
        });
    }
    Ok(ops)
}

/// A blend mode's number in the shader.
fn blend_id(b: Blend) -> f32 {
    match b {
        Blend::Normal | Blend::Plus => 0.0,
        Blend::Multiply => 1.0,
        Blend::Screen => 2.0,
        Blend::Overlay => 3.0,
        Blend::SoftLight => 4.0,
        Blend::ColorDodge => 5.0,
    }
}

struct ClipRec {
    inv: Affine,
    scale: f32,
    rr: RRect,
    bounds: IRect,
    /// The pixels the clip lets through completely (axis-aligned clips only).
    solid: Option<IRect>,
}

struct LayerState {
    target: usize,
    rect: IRect,
    scale: f32,
    effects: Effects,
    clips: Vec<ClipRec>,
    /// Where the current clip stack sits in the parameters (written when it changes).
    clip_off: i32,
    dirty: IRect,
}

/// What a draw does to the pixels already there.
#[derive(Clone, Copy, PartialEq)]
enum DrawHow {
    /// Source over, the usual; `Some` also reads this target as the backdrop of a blend mode.
    Over(Option<usize>),
    /// Adds, for a layer blending with "plus".
    Plus,
    /// Multiplies by the source's alpha.
    Mask,
}

enum Cmd {
    Clear { target: usize, color: [f32; 4] },
    Draw { target: usize, first: usize, count: usize, image: Option<u32>, layer: Option<usize>, how: DrawHow },
    /// Copies a target, so a blend mode can read what it is drawing onto.
    Backdrop { from: usize, to: usize },
    Blur { target: usize, region: IRect, sigma: f32 },
    Release { target: usize },
}

/// A render target: a texture and its framebuffer over `rect` (in its layer's pixels).
#[cfg(not(target_os = "macos"))]
struct Target {
    tex: GLuint,
    /// Float targets carry a depth buffer for occlusion (see `covers`).
    _depth: GLuint,
    fbo: GLuint,
    storage: (i32, i32),
    w: i32,
    h: i32,
}

struct GpuImage {
    tex: u32,
    levels: Vec<(usize, usize)>,
}

#[cfg(not(target_os = "macos"))]
struct Programs {
    draw: Program,
    depth: Program,
    blur: Program,
    yuv: Program,
    yuv_packed: Program,
    yuv_compute: Program,
    rgba: Program,
}

#[cfg(not(target_os = "macos"))]
pub struct GpuRaster {
    _ctx: Context,
    width: u32,
    height: u32,
    progs: Programs,
    vao: GLuint,
    instance_buf: GLuint,
    params_buf: GLuint,
    segs_buf: GLuint,
    glyphs: HashMap<u64, Vec<Verb>>,
    images: HashMap<u32, GpuImage>,
    /// Free targets by size.
    pool: Vec<Target>,
    root: Option<Target>,
    out_yuv: Option<Target>,
    out_rgba: Option<Target>,
    pbo: GLuint,
    /// The readback buffer, persistently mapped from cached client memory when the driver offers
    /// EXT_buffer_storage (reading a plain PBO goes through uncached memory, ~1.5 GB/s here).
    mapped: *const u8,
    mapped_len: usize,
    /// The I420 output buffer written by the compute pass, persistently mapped (null when the
    /// compute path is off or unavailable).
    yuv_buf: GLuint,
    yuv_mapped: *const u8,
    // Per-frame build state.
    params: Vec<[f32; 4]>,
    segs: Vec<[f32; 4]>,
    /// Per instance: box, (kind, parameter offset, clip offset, clip count), (sequence, -, -, -).
    instances: Vec<[i32; 12]>,
    /// Occlusion, the GPU form of the CPU raster's holes: per target, the device rects that
    /// opaque solid fills cover completely, at their sequence number. They are drawn into the
    /// depth buffer first (keeping the latest per pixel); every draw then passes the depth test
    /// only where no later opaque fill will cover it, so hidden pixels are never shaded.
    covers: Vec<Vec<[i32; 12]>>,
    cover_ranges: Vec<(usize, usize)>,
    seq: i32,
    cmds: Vec<Cmd>,
    rects: Vec<IRect>,
    scratch: Vec<Seg>,
    /// Draw calls issued by the last render (for the report).
    pub draws: usize,
    /// Milliseconds the last render spent building on the CPU, and submitting.
    pub build_ms: f64,
    pub submit_ms: f64,
    /// When set, every command is waited on and timed: (description, ms).
    pub profile: Option<Vec<(String, f64)>>,
    /// The float format of the frame and layers: RGBA16F (half the memory traffic) or RGBA32F.
    surface: GLenum,
}

fn key(font: u32, glyph: u32) -> u64 {
    ((font as u64) << 32) | glyph as u64
}

fn scaled(m: &Affine, s: f32) -> Affine {
    if s == 1.0 {
        *m
    } else {
        m.then(&Affine { a: s, b: 0.0, c: 0.0, d: s, e: 0.0, f: 0.0 })
    }
}

/// The device pixels a transformed rounded rect covers completely, when the transform is
/// axis-aligned (the CPU raster's `solid_device_rect`); conservative by one pixel.
fn solid_device_rect(t: &Affine, rect: &[f32; 4], radius: f32) -> Option<IRect> {
    if t.b != 0.0 || t.c != 0.0 {
        return None;
    }
    let [x, y, w, h] = *rect;
    let (xa, xb) = (t.a * x + t.e, t.a * (x + w) + t.e);
    let (ya, yb) = (t.d * y + t.f, t.d * (y + h) + t.f);
    let inset = radius.max(0.0) * t.a.abs().max(t.d.abs()) + 1.0;
    let (x0, x1) = (xa.min(xb) + inset, xa.max(xb) - inset);
    let (y0, y1) = (ya.min(yb) + inset, ya.max(yb) - inset);
    if !(x1 > x0 && y1 > y0) {
        return None;
    }
    Some(IRect::new(x0.ceil() as i32, y0.ceil() as i32, x1.floor() as i32, y1.floor() as i32))
}

fn mul3(a: &[f32; 9], b: &[f32; 9]) -> [f32; 9] {
    let mut out = [0.0f32; 9];
    for i in 0..3 {
        for j in 0..3 {
            out[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
        }
    }
    out
}

/// layer.rs's Gaussian weights (σ ≤ 3).
fn kernel(sigma: f32) -> Vec<f32> {
    let rad = (3.0 * sigma) as i32 + 1;
    let mut k: Vec<f32> = (-rad..=rad).map(|i| raster::math::exp(-((i * i) as f32) / (2.0 * sigma * sigma))).collect();
    let total: f32 = k.iter().sum();
    for v in &mut k {
        *v /= total;
    }
    k
}

/// layer.rs's three box sizes (σ > 3).
fn boxes(sigma: f32) -> [usize; 3] {
    let n = 3.0;
    let w_ideal = (12.0 * sigma * sigma / n + 1.0).sqrt();
    let mut wl = w_ideal as i32;
    if wl % 2 == 0 {
        wl -= 1;
    }
    let wl = wl.max(1);
    let wu = wl + 2;
    let m_ideal = (12.0 * sigma * sigma - n * (wl * wl) as f32 - 4.0 * n * wl as f32 - 3.0 * n) / (-4.0 * wl as f32 - 4.0);
    let m = (m_ideal + 0.5).floor() as i32;
    let mut out = [0usize; 3];
    for (i, o) in out.iter_mut().enumerate() {
        *o = if (i as i32) < m { wl as usize } else { wu as usize };
    }
    out
}

#[cfg(not(target_os = "macos"))]
impl GpuRaster {
    pub fn new() -> Result<GpuRaster, String> {
        Self::on_context(Context::headless()?)
    }

    pub(crate) fn on_context(ctx: Context) -> Result<GpuRaster, String> {
        let progs = Programs {
            draw: Program::new(shaders::QUAD_VS, &shaders::draw_fs())?,
            depth: Program::new(shaders::QUAD_VS, shaders::DEPTH_FS)?,
            blur: Program::new(shaders::FULL_VS, shaders::BLUR_FS)?,
            yuv: Program::new(shaders::FULL_VS, &shaders::yuv_fs())?,
            yuv_packed: Program::new(shaders::FULL_VS, &shaders::yuv_packed_fs())?,
            yuv_compute: Program::compute(shaders::YUV_CS)?,
            rgba: Program::new(shaders::FULL_VS, &shaders::rgba_fs())?,
        };
        let mut ids = [0u32; 4];
        let mut vao = 0;
        unsafe {
            glGenBuffers(4, ids.as_mut_ptr());
            glGenVertexArrays(1, &mut vao);
            glBindVertexArray(vao);
            glPixelStorei(PACK_ALIGNMENT, 1);
            glPixelStorei(UNPACK_ALIGNMENT, 1);
        }
        Ok(GpuRaster {
            _ctx: ctx,
            width: 0,
            height: 0,
            progs,
            vao,
            instance_buf: ids[0],
            params_buf: ids[1],
            segs_buf: ids[2],
            pbo: ids[3],
            mapped: std::ptr::null(),
            mapped_len: 0,
            yuv_buf: 0,
            yuv_mapped: std::ptr::null(),
            glyphs: HashMap::new(),
            images: HashMap::new(),
            pool: Vec::new(),
            root: None,
            out_yuv: None,
            out_rgba: None,
            params: Vec::new(),
            segs: Vec::new(),
            instances: Vec::new(),
            covers: Vec::new(),
            cover_ranges: Vec::new(),
            seq: 1,
            cmds: Vec::new(),
            rects: Vec::new(),
            scratch: Vec::new(),
            draws: 0,
            build_ms: 0.0,
            submit_ms: 0.0,
            profile: None,
            surface: if std::env::var("GPU_SURFACE").as_deref() == Ok("f32") { RGBA32F } else { RGBA16F },
        })
    }

    pub fn renderer_name(&self) -> String {
        self._ctx.string(RENDERER)
    }

    // Animated perspective layers can have a different exact extent on every
    // frame. Keep a bounded LRU of unused targets while the GL context is live.
    // Live targets and the root are never members of the pool.
    fn recycle(&mut self, target: Target) {
        const MAX_BYTES: u64 = 192 * 1024 * 1024;
        const MAX_TARGETS: usize = 48;
        // RGBA plus DEPTH_COMPONENT32F. Only surfaces enter this pool.
        let stride = if self.surface == RGBA32F { 20 } else { 12 };
        let bytes = |t: &Target| u64::from(t.storage.0.unsigned_abs()) * u64::from(t.storage.1.unsigned_abs()) * stride;
        self.pool.push(target);
        let mut resident: u64 = self.pool.iter().map(bytes).sum();
        while resident > MAX_BYTES || self.pool.len() > MAX_TARGETS {
            let old = self.pool.remove(0);
            resident -= bytes(&old);
            unsafe {
                glDeleteFramebuffers(1, &old.fbo);
                glDeleteTextures(1, &old.tex);
                glDeleteTextures(1, &old._depth);
            }
        }
    }

    // Layer sampling uses integer texel coordinates clipped to its logical
    // rect. Reuse the smallest fitting allocation across animated sizes. The
    // root and YUV output still have exact backing dimensions.
    fn layer_target(&mut self, r: IRect) -> Result<Target, String> {
        let w = r.x1.checked_sub(r.x0).ok_or("layer width overflow")?.max(0);
        let h = r.y1.checked_sub(r.y0).ok_or("layer height overflow")?.max(0);
        let best = self.pool.iter().enumerate()
            .filter(|(_, t)| t.storage.0 >= w && t.storage.1 >= h)
            .min_by_key(|(_, t)| i64::from(t.storage.0) * i64::from(t.storage.1))
            .map(|(i, _)| i);
        let mut target = match best {
            Some(i) => self.pool.remove(i),
            None => self.target(w, h, self.surface)?,
        };
        target.w = w;
        target.h = h;
        Ok(target)
    }

    fn target(&mut self, w: i32, h: i32, format: GLenum) -> Result<Target, String> {
        let (mut tex, mut fbo, mut depth) = (0, 0, 0);
        unsafe {
            glGenTextures(1, &mut tex);
            glBindTexture(TEXTURE_2D, tex);
            glTexStorage2D(TEXTURE_2D, 1, format, w.max(1), h.max(1));
            glTexParameteri(TEXTURE_2D, TEXTURE_MIN_FILTER, NEAREST);
            glTexParameteri(TEXTURE_2D, TEXTURE_MAG_FILTER, NEAREST);
            glGenFramebuffers(1, &mut fbo);
            glBindFramebuffer(FRAMEBUFFER, fbo);
            glFramebufferTexture2D(FRAMEBUFFER, COLOR_ATTACHMENT0, TEXTURE_2D, tex, 0);
            if format == self.surface {
                glGenTextures(1, &mut depth);
                glBindTexture(TEXTURE_2D, depth);
                glTexStorage2D(TEXTURE_2D, 1, DEPTH_COMPONENT32F, w.max(1), h.max(1));
                glFramebufferTexture2D(FRAMEBUFFER, DEPTH_ATTACHMENT, TEXTURE_2D, depth, 0);
            }
            let status = glCheckFramebufferStatus(FRAMEBUFFER);
            if status != FRAMEBUFFER_COMPLETE {
                return Err(format!("framebuffer {w}x{h} incomplete ({status:#x})"));
            }
        }
        Ok(Target { tex, _depth: depth, fbo, storage: (w.max(1), h.max(1)), w, h })
    }

    /// No mapped buffers or readback targets in the resident path.
    pub fn init_surface(&mut self, width: u32, height: u32) -> Result<(), String> {
        if self.root.is_some() || width == 0 || height == 0 || width > 8192 || height > 8192 {
            return Err("expected one non-empty surface per session".into());
        }
        let w = i32::try_from(width).map_err(|_| "width overflow")?;
        let h = i32::try_from(height).map_err(|_| "height overflow")?;
        self.width = width;
        self.height = height;
        self.root = Some(self.target(w, h, self.surface)?);
        Ok(())
    }

    pub fn composite_texture(&self) -> GLuint {
        self.root.as_ref().map_or(0, |t| t.tex)
    }

    pub fn release_video(&mut self, id: u32) {
        if let Some(image) = self.images.remove(&id) {
            unsafe { glDeleteTextures(1, &image.tex) };
        }
    }

    /// Each image slot owns a stable integer texture with the same levels as static images.
    pub fn video_texture(&mut self, id: u32, width: u32, height: u32) -> GLuint {
        let (Ok(mut w), Ok(mut h)) = (usize::try_from(width), usize::try_from(height)) else {
            return 0;
        };
        if w == 0 || h == 0 || w > 4096 || h > 4096 || w * h > 4096 * 2304 || self.root.is_none() {
            return 0;
        }
        if let Some(image) = self.images.get(&id) {
            return if image.levels.first() == Some(&(w, h)) {
                image.tex
            } else {
                0
            };
        }
        let mut levels = vec![(w, h)];
        while w > 1 || h > 1 {
            w = (w / 2).max(1);
            h = (h / 2).max(1);
            levels.push((w, h));
        }
        let (Ok(count), Ok(width), Ok(height)) = (
            i32::try_from(levels.len()),
            i32::try_from(width),
            i32::try_from(height),
        ) else {
            return 0;
        };
        let mut tex = 0;
        unsafe {
            glGenTextures(1, &mut tex);
            glBindTexture(TEXTURE_2D, tex);
            glTexStorage2D(TEXTURE_2D, count, RGBA8UI, width, height);
            glTexParameteri(TEXTURE_2D, TEXTURE_MIN_FILTER, NEAREST);
            glTexParameteri(TEXTURE_2D, TEXTURE_MAG_FILTER, NEAREST);
            glTexParameteri(TEXTURE_2D, TEXTURE_MAX_LEVEL, count - 1);
        }
        if unsafe { glGetError() } != 0 {
            unsafe { glDeleteTextures(1, &tex) };
            return 0;
        }
        self.images.insert(id, GpuImage { tex, levels });
        tex
    }

    pub fn init(&mut self, width: u32, height: u32) -> Result<(), String> {
        self.width = width;
        self.height = height;
        let (w, h) = (width as i32, height as i32);
        self.root = Some(self.target(w, h, self.surface)?);
        // I420 as packed RGBA8 (four bytes per fragment) when the width allows, else one per R8 texel.
        self.out_yuv = Some(if w % 8 == 0 && std::env::var("GPU_YUV").as_deref() != Ok("r8") { self.target(w / 4, h + h / 2, RGBA8)? } else { self.target(w, h + h / 2, R8)? });
        self.out_rgba = Some(self.target(w, h, RGBA8)?);
        let len = (w * h * 4) as usize;
        let storage = proc_address("glBufferStorageEXT");
        unsafe {
            let mut fresh = 0;
            glGenBuffers(1, &mut fresh);
            self.pbo = fresh;
            glBindBuffer(PIXEL_PACK_BUFFER, self.pbo);
            self.mapped = std::ptr::null();
            if !storage.is_null() && std::env::var("GPU_READBACK").as_deref() != Ok("pbo") {
                let buffer_storage: BufferStorage = std::mem::transmute(storage);
                let flags = MAP_READ_BIT | MAP_PERSISTENT_BIT | MAP_COHERENT_BIT;
                buffer_storage(PIXEL_PACK_BUFFER, len as isize, std::ptr::null(), flags | CLIENT_STORAGE_BIT);
                self.mapped = glMapBufferRange(PIXEL_PACK_BUFFER, 0, len as isize, flags).cast::<u8>().cast_const();
                self.mapped_len = len;
            }
            if self.mapped.is_null() {
                glBufferData(PIXEL_PACK_BUFFER, len as isize, std::ptr::null(), STREAM_READ);
            }
            glBindBuffer(PIXEL_PACK_BUFFER, 0);
            self.yuv_mapped = std::ptr::null();
            if !storage.is_null() && w % 16 == 0 && h % 2 == 0 && std::env::var("GPU_YUV").is_err() {
                let buffer_storage: BufferStorage = std::mem::transmute(storage);
                let mut b = 0;
                glGenBuffers(1, &mut b);
                self.yuv_buf = b;
                glBindBuffer(SHADER_STORAGE_BUFFER, b);
                let size = (w * h * 3 / 2) as isize;
                let flags = MAP_READ_BIT | MAP_PERSISTENT_BIT | MAP_COHERENT_BIT;
                buffer_storage(SHADER_STORAGE_BUFFER, size, std::ptr::null(), flags | CLIENT_STORAGE_BIT);
                self.yuv_mapped = glMapBufferRange(SHADER_STORAGE_BUFFER, 0, size, flags).cast::<u8>().cast_const();
                glBindBuffer(SHADER_STORAGE_BUFFER, 0);
            }
        }
        Ok(())
    }

}

impl GpuRaster {
    pub fn define_glyph(&mut self, font: u32, glyph: u32, bytes: &[u8]) -> Result<(), Fail> {
        let verbs = Reader::new(bytes).verbs()?;
        self.glyphs.insert(key(font, glyph), verbs);
        Ok(())
    }

    pub fn has_glyph(&self, font: u32, glyph: u32) -> bool {
        self.glyphs.contains_key(&key(font, glyph))
    }

    pub fn has_image(&self, id: u32) -> bool {
        self.images.contains_key(&id)
    }

    /// Uploads an image (QOI or a raw YUV frame) with the CPU raster's own mip chain, as integer texels.
    #[cfg(not(target_os = "macos"))]
    pub fn load_image(&mut self, id: u32, bytes: &[u8]) -> Result<(), String> {
        let image = Image::from_bytes(bytes)?;
        const RGBA_INTEGER: GLenum = 0x8D99;
        let mut tex = 0;
        unsafe {
            glGenTextures(1, &mut tex);
            glBindTexture(TEXTURE_2D, tex);
            glTexStorage2D(TEXTURE_2D, image.level_count() as i32, RGBA8UI, image.width() as i32, image.height() as i32);
            for (i, l) in (0..image.level_count()).filter_map(|i| Some((i, image.level(i)?))) {
                glTexSubImage2D(TEXTURE_2D, i as i32, 0, 0, l.w as i32, l.h as i32, RGBA_INTEGER, UNSIGNED_BYTE, l.data.as_ptr().cast());
            }
            glTexParameteri(TEXTURE_2D, TEXTURE_MIN_FILTER, NEAREST);
            glTexParameteri(TEXTURE_2D, TEXTURE_MAG_FILTER, NEAREST);
            glTexParameteri(TEXTURE_2D, TEXTURE_MAX_LEVEL, image.level_count() as i32 - 1);
        }
        // The map owns the texture for this slot. Replacing the integer name alone
        // leaves its GL object alive for the lifetime of the context.
        let levels = (0..image.level_count()).filter_map(|i| image.level(i)).map(|l| (l.w, l.h)).collect();
        if let Some(previous) = self.images.insert(id, GpuImage { tex, levels }) {
            unsafe { glDeleteTextures(1, &previous.tex) };
        }
        Ok(())
    }

    // ------------------------------------------------------------------ build

    fn param(&mut self, v: [f32; 4]) {
        self.params.push(v);
    }

    fn inv_params(&mut self, inv: &Affine, scale: f32, px: f32) {
        self.param([inv.a, inv.b, inv.c, inv.d]);
        self.param([inv.e, inv.f, scale, px]);
    }

    fn rrect_params(&mut self, rr: &RRect) {
        self.param([rr.cx, rr.cy, rr.hx, rr.hy]);
        self.param(rr.r);
    }

    fn paint_params(&mut self, paint: &Paint, lut: bool) {
        let lut = if lut { 1.0 } else { 0.0 };
        match paint {
            Paint::Solid(c) => {
                self.param([0.0, 0.0, 0.0, 0.0]);
                self.param(*c);
            }
            Paint::Linear { x0, y0, dx, dy, inv_len2, stops } => {
                self.param([1.0, stops.len() as f32, lut, 0.0]);
                self.param([*x0, *y0, *dx, *dy]);
                self.param([*inv_len2, 0.0, 0.0, 0.0]);
                self.stops(stops);
            }
            Paint::Radial { cx, cy, irx, iry, stops } => {
                self.param([2.0, stops.len() as f32, lut, 0.0]);
                self.param([*cx, *cy, *irx, *iry]);
                self.param([0.0; 4]);
                self.stops(stops);
            }
            Paint::Noise { ridged, band, inv_size, threshold, soft, color } => {
                self.param([3.0, if *ridged { 1.0 } else { 0.0 }, if *band { 1.0 } else { 0.0 }, 0.0]);
                self.param([*inv_size, *threshold, *soft, 0.0]);
                self.param(*color);
            }
        }
    }

    fn stops(&mut self, stops: &[raster::paint::Stop]) {
        let mut offs = [0.0f32; 16];
        for (o, s) in offs.iter_mut().zip(stops) {
            *o = s.offset;
        }
        for c in offs.chunks_exact(4) {
            self.param([c[0], c[1], c[2], c[3]]);
        }
        for s in stops {
            self.param(s.color);
        }
    }

    fn layer<'a>(layers: &'a mut [LayerState]) -> Result<&'a mut LayerState, Fail> {
        layers.last_mut().ok_or_else(|| Fail::new(E_STATE, "no layer"))
    }

    /// The op's device box limited to its layer and clips, recorded as touched.
    fn visible(layer: &mut LayerState, bbox: IRect) -> IRect {
        let clip = layer.clips.iter().fold(IRect::ALL, |acc, c| acc.intersect(&c.bounds));
        let b = bbox.intersect(&layer.rect).intersect(&clip);
        if !b.is_empty() {
            layer.dirty = layer.dirty.union(&b);
        }
        b
    }

    fn write_clips(&mut self, layers: &mut [LayerState]) -> Result<(), Fail> {
        let layer = Self::layer(layers)?;
        if layer.clips.is_empty() {
            layer.clip_off = 0;
            return Ok(());
        }
        let off = self.params.len() as i32;
        let recs: Vec<[f32; 4]> = layer.clips.iter().flat_map(|c| [[c.inv.a, c.inv.b, c.inv.c, c.inv.d], [c.inv.e, c.inv.f, c.scale, 0.0], [c.rr.cx, c.rr.cy, c.rr.hx, c.rr.hy], c.rr.r]).collect();
        self.params.extend(recs);
        Self::layer(layers)?.clip_off = off;
        Ok(())
    }

    fn add(&mut self, layer: &LayerState, b: IRect, kind: i32, off: usize, image: Option<u32>, source: Option<usize>) {
        let i = self.instances.len();
        self.instances.push([b.x0, b.y0, b.x1, b.y1, kind, off as i32, layer.clip_off, layer.clips.len() as i32, self.seq, 0, 0, 0]);
        self.seq += 1;
        if let Some(Cmd::Draw { target, first, count, image: im, layer: ly, how: DrawHow::Over(None) }) = self.cmds.last_mut() {
            if *target == layer.target && *first + *count == i && *im == image && *ly == source {
                *count += 1;
                return;
            }
        }
        self.cmds.push(Cmd::Draw { target: layer.target, first: i, count: 1, image, layer: source, how: DrawHow::Over(None) });
    }

    /// A layer's composite, in the way its blend mode needs. Normal shares a batch with its
    /// neighbours; the others each get their own draw (and the rest of the frame stays in order).
    fn add_composite(&mut self, parent: &LayerState, b: IRect, kind: i32, off: usize, source: usize, blend: Blend) {
        match blend {
            Blend::Normal => self.add(parent, b, kind, off, None, Some(source)),
            Blend::Plus => self.add_how(parent, b, kind, off, source, DrawHow::Plus),
            _ => {
                let to = self.rects.len();
                self.rects.push(parent.rect);
                self.covers.push(Vec::new());
                self.cmds.push(Cmd::Backdrop { from: parent.target, to });
                self.add_how(parent, b, kind, off, source, DrawHow::Over(Some(to)));
                self.cmds.push(Cmd::Release { target: to });
            }
        }
    }

    fn add_how(&mut self, layer: &LayerState, b: IRect, kind: i32, off: usize, source: usize, how: DrawHow) {
        let i = self.instances.len();
        self.instances.push([b.x0, b.y0, b.x1, b.y1, kind, off as i32, layer.clip_off, layer.clips.len() as i32, self.seq, 0, 0, 0]);
        self.seq += 1;
        self.cmds.push(Cmd::Draw { target: layer.target, first: i, count: 1, image: None, layer: Some(source), how });
    }

    /// Where a blend mode and the color filter go in a composite's parameters.
    fn composite_params(&mut self, fx: &Effects) {
        let filtered = if fx.filtered() { 1.0 } else { 0.0 };
        self.param([filtered, fx.contrast, fx.hue_cos, fx.hue_sin]);
        self.param([blend_id(fx.blend), 0.0, 0.0, 0.0]);
    }

    /// Builds the frame's instances and commands from a display list.
    fn build(&mut self, bytes: &[u8]) -> Result<(), Fail> {
        let mut r = Reader::new(bytes);
        if r.u32()? != MAGIC || r.u32()? != raster::list::VERSION {
            return Err(Fail::new(E_HEADER, format!("not a v{} tongue display list", raster::list::VERSION)));
        }
        let (w, h) = (r.u32()?, r.u32()?);
        if w != self.width || h != self.height {
            return Err(Fail::new(E_HEADER, format!("list is {w}x{h}, surface {}x{}", self.width, self.height)));
        }
        let clear = r.color()?;
        let ops = decode(&mut r)?;
        self.params.clear();
        self.segs.clear();
        self.instances.clear();
        self.cmds.clear();
        self.rects.clear();
        self.covers.clear();
        self.covers.push(Vec::new());
        self.seq = 1;
        let frame = IRect::new(0, 0, w as i32, h as i32);
        self.rects.push(frame);
        self.cmds.push(Cmd::Clear { target: 0, color: clear });
        let no_fx = Effects { opacity: 1.0, brightness: 1.0, saturate: 1.0, blur: 0.0, contrast: 1.0, hue_cos: 1.0, hue_sin: 0.0, blend: Blend::Normal };
        let mut layers = vec![LayerState { target: 0, rect: frame, scale: 1.0, effects: no_fx, clips: Vec::new(), clip_off: 0, dirty: IRect::EMPTY }];
        let mut raw = Affine::IDENTITY;
        let mut t = Affine::IDENTITY;
        for op in &ops {
            match op {
                Op::Transform(m) => {
                    raw = *m;
                    t = scaled(m, Self::layer(&mut layers)?.scale);
                }
                Op::FillRRect { rect, radii, paint } => self.rrect_op(&mut layers, &t, *rect, *radii, None, paint)?,
                Op::StrokeRRect { rect, radii, width, paint } => {
                    if *width > 0.0 {
                        self.rrect_op(&mut layers, &t, *rect, *radii, Some(*width), paint)?;
                    }
                }
                Op::Shadow { rect, radius, sigma, color } => {
                    if !(*sigma > 0.05) {
                        self.rrect_op(&mut layers, &t, *rect, [*radius; 4], None, &Paint::Solid(*color))?;
                        continue;
                    }
                    let inv = match t.invert() {
                        Some(i) => i,
                        None => continue,
                    };
                    let [x, y, w, h] = *rect;
                    let rr = RRect::new(x, y, w, h, [*radius; 4]);
                    let corner = rr.r[0].min(rr.hx).min(rr.hy);
                    let reach = 3.0 * sigma;
                    let layer = Self::layer(&mut layers)?;
                    let b = Self::visible(layer, t.bounds(x - reach, y - reach, w + 2.0 * reach, h + 2.0 * reach, 1.0));
                    if b.is_empty() {
                        continue;
                    }
                    let axis = t.b == 0.0 && t.c == 0.0;
                    let (zx, zy) = if corner > 0.0 { (rr.hx - corner - 2.0 * sigma, rr.hy - corner - 2.0 * sigma) } else { (1e30, 1e30) };
                    let off = self.params.len();
                    self.inv_params(&inv, 0.0, 0.0);
                    self.param([rr.cx, rr.cy, rr.hx, rr.hy]);
                    self.param([corner, *sigma, if axis { 1.0 } else { 0.0 }, reach]);
                    self.param(*color);
                    self.param([zx, zy, 0.0, 0.0]);
                    self.param(rr.r);
                    let layer = Self::layer(&mut layers)?;
                    self.add(layer, b, 2, off, None, None);
                }
                Op::FillPath { even_odd, paint, verbs } => {
                    let inv = t.invert().unwrap_or(Affine::IDENTITY);
                    self.scratch.clear();
                    if !path::flatten(verbs, &t, &mut self.scratch) {
                        continue;
                    }
                    let layer = Self::layer(&mut layers)?;
                    let b = Self::visible(layer, path::bounds(&self.scratch));
                    if b.is_empty() {
                        continue;
                    }
                    let start = self.segs.len();
                    let segs: Vec<[f32; 4]> = self.scratch.iter().map(|s| [s.x0, s.y0, s.x1, s.y1]).collect();
                    self.segs.extend(segs);
                    let off = self.params.len();
                    self.inv_params(&inv, 0.0, 0.0);
                    self.param([start as f32, self.scratch.len() as f32, if *even_odd { 1.0 } else { 0.0 }, 0.0]);
                    self.paint_params(paint, false);
                    let layer = Self::layer(&mut layers)?;
                    self.add(layer, b, 3, off, None, None);
                }
                Op::Glyphs { font, size, color, run } => {
                    for &(glyph, x, y) in run {
                        let outline = match self.glyphs.get(&key(*font, glyph)) {
                            Some(o) => o,
                            None => return Err(Fail::new(E_MISSING, format!("glyph {glyph} of font {font} was never defined"))),
                        };
                        if outline.is_empty() {
                            continue;
                        }
                        let m = Affine { a: *size, b: 0.0, c: 0.0, d: -*size, e: x, f: y }.then(&t);
                        self.scratch.clear();
                        if !path::flatten(outline, &m, &mut self.scratch) {
                            continue;
                        }
                        let layer = Self::layer(&mut layers)?;
                        let b = Self::visible(layer, path::bounds(&self.scratch));
                        if b.is_empty() {
                            continue;
                        }
                        let start = self.segs.len();
                        let segs: Vec<[f32; 4]> = self.scratch.iter().map(|s| [s.x0, s.y0, s.x1, s.y1]).collect();
                        self.segs.extend(segs);
                        let off = self.params.len();
                        self.inv_params(&Affine::IDENTITY, 0.0, 0.0);
                        self.param([start as f32, self.scratch.len() as f32, 0.0, 1.0]);
                        self.paint_params(&Paint::Solid(*color), false);
                        let layer = Self::layer(&mut layers)?;
                        self.add(layer, b, 3, off, None, None);
                    }
                }
                Op::Image { id, src, dst, radius, opacity } => {
                    let [sx, sy, sw, sh] = *src;
                    let [dx, dy, dw, dh] = *dst;
                    if !(sw > 0.0 && sh > 0.0 && dw > 0.0 && dh > 0.0 && *opacity > 0.0) {
                        continue;
                    }
                    let inv = match t.invert() {
                        Some(i) => i,
                        None => continue,
                    };
                    let scale = t.scale();
                    let img = match self.images.get(id) {
                        Some(i) => i,
                        None => return Err(Fail::new(E_MISSING, format!("image {id} was never loaded"))),
                    };
                    let mut minify = (sw / dw).max(sh / dh) / scale;
                    let mut level = 0;
                    while minify >= 2.0 && level + 1 < img.levels.len() {
                        minify *= 0.5;
                        level += 1;
                    }
                    let (lw, lh) = img.levels[level];
                    let (w0, h0) = img.levels[0];
                    let kx = lw as f32 / w0.max(1) as f32;
                    let ky = lh as f32 / h0.max(1) as f32;
                    let (ux, vy) = (sw / dw * kx, sh / dh * ky);
                    let rr = RRect::new(dx, dy, dw, dh, [*radius; 4]);
                    let layer = Self::layer(&mut layers)?;
                    let b = Self::visible(layer, t.bounds(dx, dy, dw, dh, 1.0));
                    if b.is_empty() {
                        continue;
                    }
                    let off = self.params.len();
                    self.inv_params(&inv, scale, 1.0 / scale);
                    self.rrect_params(&rr);
                    self.param([ux, vy, sx * kx - dx * ux, sy * ky - dy * vy]);
                    self.param([sx * kx, sy * ky, (sx + sw) * kx, (sy + sh) * ky]);
                    self.param([level as f32, opacity.min(1.0), 0.0, 0.0]);
                    let layer = Self::layer(&mut layers)?;
                    self.add(layer, b, 4, off, Some(*id), None);
                }
                Op::PushClip { rect, radius } => {
                    let [x, y, w, h] = *rect;
                    let clip = match t.invert() {
                        Some(inv) => ClipRec { rr: RRect::new(x, y, w, h, [*radius; 4]), inv, scale: t.scale(), bounds: t.bounds(x, y, w, h, 1.0), solid: solid_device_rect(&t, rect, *radius) },
                        None => ClipRec { rr: RRect::new(0.0, 0.0, 0.0, 0.0, [0.0; 4]), inv: Affine::IDENTITY, scale: 1.0, bounds: IRect::EMPTY, solid: None },
                    };
                    Self::layer(&mut layers)?.clips.push(clip);
                    self.write_clips(&mut layers)?;
                }
                Op::PopClip => {
                    if Self::layer(&mut layers)?.clips.pop().is_none() {
                        return Err(Fail::new(E_BALANCE, "POP_CLIP without PUSH_CLIP"));
                    }
                    self.write_clips(&mut layers)?;
                }
                Op::PushLayer { rect, effects } => {
                    let [x, y, w, h] = *rect;
                    let half = effects.blur >= 1.0 && effects.opacity > 0.0;
                    let parent_scale = Self::layer(&mut layers)?.scale;
                    let s = parent_scale * if half { 0.5 } else { 1.0 };
                    let (fw, fh) = (self.width as f32, self.height as f32);
                    let limit = IRect::around(-fw * s, -fh * s, 2.0 * fw * s, 2.0 * fh * s);
                    let r = IRect::around(x * s, y * s, (x + w.max(0.0)) * s, (y + h.max(0.0)) * s).intersect(&limit);
                    let r = if r.is_empty() { IRect::EMPTY } else { r };
                    let target = self.rects.len();
                    self.rects.push(r);
                    self.covers.push(Vec::new());
                    if !r.is_empty() {
                        self.cmds.push(Cmd::Clear { target, color: [0.0; 4] });
                    }
                    layers.push(LayerState { target, rect: r, scale: s, effects: *effects, clips: Vec::new(), clip_off: 0, dirty: IRect::EMPTY });
                    t = scaled(&raw, s);
                }
                Op::PopLayer { projective } => {
                    if layers.len() < 2 {
                        return Err(Fail::new(E_BALANCE, "POP_LAYER without PUSH_LAYER"));
                    }
                    let layer = match layers.pop() {
                        Some(l) => l,
                        None => return Err(Fail::new(E_BALANCE, "no layer")),
                    };
                    let parent_scale = Self::layer(&mut layers)?.scale;
                    t = scaled(&raw, parent_scale);
                    let fx = layer.effects;
                    let ratio = layer.scale / parent_scale;
                    let sigma = if ratio < 1.0 { ((fx.blur * parent_scale).powi(2) - 0.5).max(0.0).sqrt() * ratio } else { fx.blur * layer.scale };
                    let touched = layer.dirty.grow(reach(sigma)).intersect(&layer.rect);
                    let opacity = fx.opacity.clamp(0.0, 1.0);
                    if !touched.is_empty() && opacity > 0.0 {
                        if sigma >= 0.3 {
                            self.cmds.push(Cmd::Blur { target: layer.target, region: touched, sigma });
                        }
                        let sr = [layer.rect.x0 as f32, layer.rect.y0 as f32, layer.rect.x1 as f32, layer.rect.y1 as f32];
                        let parent = Self::layer(&mut layers)?;
                        match projective {
                            None => {
                                let region = if ratio == 1.0 { touched } else { IRect::around(touched.x0 as f32 / ratio, touched.y0 as f32 / ratio, touched.x1 as f32 / ratio, touched.y1 as f32 / ratio) };
                                let b = Self::visible(parent, region);
                                if !b.is_empty() {
                                    let off = self.params.len();
                                    self.param([ratio, opacity, fx.brightness, fx.saturate]);
                                    self.param(sr);
                                    self.composite_params(&fx);
                                    let parent = Self::layer(&mut layers)?;
                                    self.add_composite(parent, b, 5, off, layer.target, fx.blend);
                                }
                            }
                            Some(hm) => {
                                let into = [parent_scale, 0.0, 0.0, 0.0, parent_scale, 0.0, 0.0, 0.0, 1.0];
                                let out_of = [1.0 / layer.scale, 0.0, 0.0, 0.0, 1.0 / layer.scale, 0.0, 0.0, 0.0, 1.0];
                                let m = Homography { m: mul3(&mul3(&into, &hm.m), &out_of) };
                                if let Some(inv) = m.invert() {
                                    let rg = touched.grow(1);
                                    let corners = [(rg.x0 as f32, rg.y0 as f32), (rg.x1 as f32, rg.y0 as f32), (rg.x0 as f32, rg.y1 as f32), (rg.x1 as f32, rg.y1 as f32)];
                                    let mut lo = (f32::INFINITY, f32::INFINITY);
                                    let mut hi = (f32::NEG_INFINITY, f32::NEG_INFINITY);
                                    let mut behind = false;
                                    for (cx, cy) in corners {
                                        match m.apply(cx, cy) {
                                            Some((px, py)) => {
                                                lo = (lo.0.min(px), lo.1.min(py));
                                                hi = (hi.0.max(px), hi.1.max(py));
                                            }
                                            None => behind = true,
                                        }
                                    }
                                    let b = if behind { IRect::EMPTY } else { Self::visible(parent, IRect::around(lo.0 - 1.0, lo.1 - 1.0, hi.0 + 1.0, hi.1 + 1.0)) };
                                    if !b.is_empty() {
                                        let im = inv.m;
                                        let off = self.params.len();
                                        self.param([1.0, opacity, fx.brightness, fx.saturate]);
                                        self.param(sr);
                                        self.param([im[0], im[1], im[2], im[3]]);
                                        self.param([im[4], im[5], im[6], im[7]]);
                                        self.param([im[8], 0.0, 0.0, 0.0]);
                                        self.param([rg.x0 as f32 - 0.5, rg.y0 as f32 - 0.5, rg.x1 as f32 - 0.5, rg.y1 as f32 - 0.5]);
                                        self.composite_params(&fx);
                                        let parent = Self::layer(&mut layers)?;
                                        self.add_composite(parent, b, 6, off, layer.target, fx.blend);
                                    }
                                }
                            }
                        }
                    }
                    self.cmds.push(Cmd::Release { target: layer.target });
                }
                Op::PopMask { invert } => {
                    if layers.len() < 3 {
                        return Err(Fail::new(E_BALANCE, "POP_MASK needs a mask layer and a layer to mask"));
                    }
                    let mask = match layers.pop() {
                        Some(l) => l,
                        None => return Err(Fail::new(E_BALANCE, "no layer")),
                    };
                    if mask.effects.blur > 0.0 {
                        return Err(Fail::new(E_VALUE, "a mask layer has no blur of its own: blur what is inside it"));
                    }
                    t = scaled(&raw, Self::layer(&mut layers)?.scale);
                    let sr = [mask.rect.x0 as f32, mask.rect.y0 as f32, mask.rect.x1 as f32, mask.rect.y1 as f32];
                    let parent = Self::layer(&mut layers)?;
                    let region = parent.dirty.intersect(&parent.rect);
                    if !region.is_empty() {
                        let off = self.params.len();
                        self.param(sr);
                        self.param([if *invert { 1.0 } else { 0.0 }, 0.0, 0.0, 0.0]);
                        let parent = Self::layer(&mut layers)?;
                        self.add_how(parent, region, 7, off, mask.target, DrawHow::Mask);
                    }
                    self.cmds.push(Cmd::Release { target: mask.target });
                }
            }
        }
        if layers.len() != 1 {
            return Err(Fail::new(E_BALANCE, "layers still open at END"));
        }
        Ok(())
    }

    fn rrect_op(&mut self, layers: &mut [LayerState], t: &Affine, rect: [f32; 4], radii: [f32; 4], stroke: Option<f32>, paint: &Paint) -> Result<(), Fail> {
        let inv = match t.invert() {
            Some(i) => i,
            None => return Ok(()),
        };
        let [x, y, w, h] = rect;
        let scale = t.scale();
        let rr = RRect::new(x, y, w, h, radii);
        let layer = Self::layer(layers)?;
        let b = Self::visible(layer, t.bounds(x, y, w, h, 1.0));
        if b.is_empty() {
            return Ok(());
        }
        let off = self.params.len();
        self.inv_params(&inv, scale, 1.0 / scale);
        self.rrect_params(&rr);
        let kind = match stroke {
            None => {
                self.paint_params(paint, true);
                0
            }
            Some(width) => {
                let inner = rr.inset(width);
                let i = inner.unwrap_or(rr);
                self.rrect_params(&i);
                self.param([if inner.is_some() { 1.0 } else { 0.0 }, 0.0, 0.0, 0.0]);
                self.paint_params(paint, false);
                1
            }
        };
        let layer = Self::layer(layers)?;
        self.add(layer, b, kind, off, None, None);
        // An opaque solid fill hides everything drawn before it in this layer where it covers.
        if let (None, Paint::Solid(c)) = (stroke, paint) {
            if c[3] >= 1.0 {
                if let Some(mut d) = solid_device_rect(t, &rect, radii[0].max(radii[1]).max(radii[2]).max(radii[3])) {
                    for cl in &layer.clips {
                        d = match cl.solid {
                            Some(cr) => d.intersect(&cr),
                            None => IRect::EMPTY,
                        };
                    }
                    let d = d.intersect(&layer.rect);
                    if !d.is_empty() {
                        let seq = self.seq - 1;
                        if let Some(list) = self.covers.get_mut(layer.target) {
                            list.push([d.x0, d.y0, d.x1, d.y1, 0, 0, 0, 0, seq, 0, 0, 0]);
                        }
                    }
                }
            }
        }
        Ok(())
    }

}

#[cfg(not(target_os = "macos"))]
impl GpuRaster {
    // ------------------------------------------------------------------ execute

    fn upload(buf: GLuint, target: GLenum, data: &[[f32; 4]]) {
        let empty = [[0.0f32; 4]];
        let d = if data.is_empty() { &empty[..] } else { data };
        unsafe {
            glBindBuffer(target, buf);
            glBufferData(target, std::mem::size_of_val(d) as isize, d.as_ptr().cast(), STREAM_DRAW);
        }
    }

    fn bind_target(t: &Target, prog: &Program, origin: (i32, i32)) {
        unsafe {
            glBindFramebuffer(FRAMEBUFFER, t.fbo);
            glViewport(0, 0, t.w, t.h);
            glUseProgram(prog.id);
            glUniform2f(prog.loc("uOrigin"), origin.0 as f32, origin.1 as f32);
            glUniform2f(prog.loc("uSize"), t.w as f32, t.h as f32);
        }
    }

    /// Renders a display list on the GPU (the frame stays there until read).
    pub fn render(&mut self, bytes: &[u8]) -> Result<(), String> {
        let t0 = std::time::Instant::now();
        self.build(bytes).map_err(|f| f.message)?;
        self.build_ms = t0.elapsed().as_secs_f64() * 1000.0;
        Self::upload(self.params_buf, SHADER_STORAGE_BUFFER, &self.params);
        Self::upload(self.segs_buf, SHADER_STORAGE_BUFFER, &self.segs);
        unsafe {
            glBindBufferBase(SHADER_STORAGE_BUFFER, 0, self.params_buf);
            glBindBufferBase(SHADER_STORAGE_BUFFER, 1, self.segs_buf);
            glBindBuffer(ARRAY_BUFFER, self.instance_buf);
            // Covers go after the instances in the same buffer.
            self.cover_ranges.clear();
            let mut all = std::mem::take(&mut self.instances);
            let n = all.len();
            for list in &self.covers {
                self.cover_ranges.push((all.len(), list.len()));
                all.extend_from_slice(list);
            }
            if all.is_empty() {
                all.push([0; 12]);
            }
            glBufferData(ARRAY_BUFFER, std::mem::size_of_val(&all[..]) as isize, all.as_ptr().cast(), STREAM_DRAW);
            all.truncate(n);
            self.instances = all;
            glBindVertexArray(self.vao);
            for a in 0..3 {
                glEnableVertexAttribArray(a);
                glVertexAttribDivisor(a, 1);
            }
            glClearDepthf(0.0);
            glEnable(BLEND);
            glBlendFunc(ONE, ONE_MINUS_SRC_ALPHA);
        }
        let mut targets: Vec<Option<Target>> = (0..self.rects.len()).map(|_| None).collect();
        targets[0] = self.root.take();
        let cmds = std::mem::take(&mut self.cmds);
        self.draws = 0;
        let result = self.execute(&cmds, &mut targets);
        self.cmds = cmds;
        self.submit_ms = t0.elapsed().as_secs_f64() * 1000.0 - self.build_ms;
        self.root = targets[0].take();
        for t in targets.into_iter().flatten() {
            self.recycle(t);
        }
        result
    }

    fn attribs(first: usize) {
        let stride = 48;
        unsafe {
            for a in 0..3 {
                glVertexAttribIPointer(a, 4, INT, stride, (first * 48 + a as usize * 16) as *const std::ffi::c_void);
            }
        }
    }

    fn ensure(&mut self, targets: &mut [Option<Target>], i: usize) -> Result<(), String> {
        if targets[i].is_none() {
            let r = self.rects[i];
            targets[i] = Some(self.layer_target(r)?);
        }
        Ok(())
    }

    fn execute(&mut self, cmds: &[Cmd], targets: &mut [Option<Target>]) -> Result<(), String> {
        let image_loc = self.progs.draw.loc("uImage");
        let layer_loc = self.progs.draw.loc("uLayer");
        for cmd in cmds {
            let t0 = std::time::Instant::now();
            self.run(cmd, targets, image_loc, layer_loc)?;
            if self.profile.is_some() {
                unsafe { glFinish() };
                let ms = t0.elapsed().as_secs_f64() * 1000.0;
                let what = match cmd {
                    Cmd::Clear { target, .. } => format!("clear t{target}"),
                    Cmd::Draw { target, first, count, .. } => {
                        let mut kinds: Vec<i32> = self.instances[*first..*first + *count].iter().map(|i| i[4]).collect();
                        kinds.dedup();
                        let area: i64 = self.instances[*first..*first + *count].iter().map(|i| (i[2] - i[0]) as i64 * (i[3] - i[1]) as i64).sum();
                        format!("draw t{target} ×{count} kinds {kinds:?} area {:.2} Mpx", area as f64 / 1e6)
                    }
                    Cmd::Blur { region, sigma, .. } => format!("blur σ{sigma:.1} {}x{}", region.width(), region.height()),
                    Cmd::Backdrop { to, .. } => format!("backdrop t{to}"),
                    Cmd::Release { .. } => continue,
                };
                if let Some(p) = &mut self.profile {
                    p.push((what, ms));
                }
            }
        }
        Ok(())
    }

    fn run(&mut self, cmd: &Cmd, targets: &mut [Option<Target>], image_loc: GLint, layer_loc: GLint) -> Result<(), String> {
        {
            match cmd {
                Cmd::Clear { target, color } => {
                    self.ensure(targets, *target)?;
                    if let Some(t) = &targets[*target] {
                        unsafe {
                            glBindFramebuffer(FRAMEBUFFER, t.fbo);
                            glViewport(0, 0, t.w, t.h);
                            glClearColor(color[0], color[1], color[2], color[3]);
                            glDepthMask(1);
                            glClear(COLOR_BUFFER_BIT | DEPTH_BUFFER_BIT);
                        }
                        let (first, count) = self.cover_ranges.get(*target).copied().unwrap_or((0, 0));
                        if count > 0 {
                            let r = self.rects[*target];
                            Self::bind_target(t, &self.progs.depth, (r.x0, r.y0));
                            unsafe {
                                glColorMask(0, 0, 0, 0);
                                glEnable(DEPTH_TEST);
                                glDepthFunc(GREATER);
                                glDepthMask(1);
                                Self::attribs(first);
                                glDrawArraysInstanced(TRIANGLES, 0, 6, count as i32);
                                glDisable(DEPTH_TEST);
                                glDepthMask(0);
                                glColorMask(1, 1, 1, 1);
                            }
                            self.draws += 1;
                        }
                    }
                }
                Cmd::Backdrop { from, to } => {
                    self.ensure(targets, *from)?;
                    self.ensure(targets, *to)?;
                    if let (Some(a), Some(b)) = (&targets[*from], &targets[*to]) {
                        unsafe {
                            glBindFramebuffer(READ_FRAMEBUFFER, a.fbo);
                            glBindFramebuffer(DRAW_FRAMEBUFFER, b.fbo);
                            glBlitFramebuffer(0, 0, a.w, a.h, 0, 0, a.w, a.h, COLOR_BUFFER_BIT, NEAREST as GLenum);
                        }
                    }
                }
                Cmd::Draw { target, first, count, image, layer, how } => {
                    self.ensure(targets, *target)?;
                    let r = self.rects[*target];
                    let t = match &targets[*target] {
                        Some(t) => t,
                        None => return Ok(()),
                    };
                    Self::bind_target(t, &self.progs.draw, (r.x0, r.y0));
                    unsafe {
                        glUniform1i(image_loc, 0);
                        glUniform1i(layer_loc, 1);
                        if let Some(id) = image {
                            if let Some(img) = self.images.get(id) {
                                glActiveTexture(TEXTURE0);
                                glBindTexture(TEXTURE_2D, img.tex);
                            }
                        }
                        if let Some(src) = layer {
                            if let Some(st) = &targets[*src] {
                                glActiveTexture(TEXTURE0 + 1);
                                glBindTexture(TEXTURE_2D, st.tex);
                            }
                        }
                        if let DrawHow::Over(Some(backdrop)) = how {
                            if let Some(st) = &targets[*backdrop] {
                                glUniform1i(self.progs.draw.loc("uBackdrop"), 2);
                                glActiveTexture(TEXTURE0 + 2);
                                glBindTexture(TEXTURE_2D, st.tex);
                            }
                        }
                        match how {
                            DrawHow::Over(_) => {}
                            DrawHow::Plus => glBlendFunc(ONE, ONE),
                            DrawHow::Mask => glBlendFunc(ZERO, SRC_ALPHA),
                        }
                        Self::attribs(*first);
                        // A mask covers everything its layer drew, whatever comes after it.
                        if *how != DrawHow::Mask {
                            glEnable(DEPTH_TEST);
                        }
                        glDepthFunc(GEQUAL);
                        glDepthMask(0);
                        glDrawArraysInstanced(TRIANGLES, 0, 6, *count as i32);
                        glDisable(DEPTH_TEST);
                        glBlendFunc(ONE, ONE_MINUS_SRC_ALPHA);
                    }
                    self.draws += 1;
                }
                Cmd::Blur { target, region, sigma } => {
                    let r = self.rects[*target];
                    let local = IRect::new(region.x0 - r.x0, region.y0 - r.y0, region.x1 - r.x0, region.y1 - r.y0);
                    let tmp = self.layer_target(r)?;
                    if let Some(t) = &targets[*target] {
                        self.blur(t, &tmp, local, *sigma);
                    }
                    self.recycle(tmp);
                }
                Cmd::Release { target } => {
                    if let Some(t) = targets[*target].take() {
                        self.recycle(t);
                    }
                }
            }
        }
        Ok(())
    }

    /// Separable passes over `region`, ping-ponging between the layer and `tmp`; the result ends
    /// in the layer.
    fn blur(&mut self, layer: &Target, tmp: &Target, region: IRect, sigma: f32) {
        let p = &self.progs.blur;
        unsafe {
            glDisable(BLEND);
            glUseProgram(p.id);
            glUniform1i(p.loc("uSrc"), 0);
            glUniform4iv(p.loc("uRegion"), 1, [region.x0, region.y0, region.x1, region.y1].as_ptr());
            glEnable(SCISSOR_TEST);
            glScissor(region.x0, region.y0, region.width() as i32, region.height() as i32);
        }
        let pass = |src: &Target, dst: &Target, dir: (i32, i32), radius: i32, k: &[f32], size: usize| unsafe {
            glBindFramebuffer(FRAMEBUFFER, dst.fbo);
            glViewport(0, 0, dst.w, dst.h);
            glActiveTexture(TEXTURE0);
            glBindTexture(TEXTURE_2D, src.tex);
            let dl = p.loc("uDir");
            let d = [dir.0, dir.1];
            glUniform2iv(dl, 1, d.as_ptr());
            glUniform1i(p.loc("uRadius"), radius);
            if !k.is_empty() {
                glUniform1fv(p.loc("uK"), k.len() as i32, k.as_ptr());
            }
            glUniform1i(p.loc("uBox"), size as i32);
            glDrawArraysInstanced(TRIANGLES, 0, 6, 1);
        };
        unsafe {
            for a in 0..3 {
                glDisableVertexAttribArray(a);
            }
        }
        if sigma <= 3.0 {
            let k = kernel(sigma);
            let rad = (k.len() / 2) as i32;
            pass(layer, tmp, (1, 0), rad, &k, 0);
            pass(tmp, layer, (0, 1), rad, &k, 0);
            self.draws += 2;
        } else {
            for size in boxes(sigma) {
                pass(layer, tmp, (1, 0), 0, &[], size);
                pass(tmp, layer, (0, 1), 0, &[], size);
                self.draws += 2;
            }
        }
        unsafe {
            glDisable(SCISSOR_TEST);
            for a in 0..3 {
                glEnableVertexAttribArray(a);
            }
            glEnable(BLEND);
        }
    }

    fn output(&self, prog: &Program, out: &Target) {
        if let Some(root) = &self.root {
            unsafe {
                glDisable(BLEND);
                for a in 0..3 {
                    glDisableVertexAttribArray(a);
                }
                glBindFramebuffer(FRAMEBUFFER, out.fbo);
                glViewport(0, 0, out.w, out.h);
                glUseProgram(prog.id);
                glActiveTexture(TEXTURE0);
                glBindTexture(TEXTURE_2D, root.tex);
                glUniform1i(prog.loc("uFrame"), 0);
                glUniform2iv(prog.loc("uSize"), 1, [root.w, root.h].as_ptr());
                glDrawArraysInstanced(TRIANGLES, 0, 6, 1);
            }
        }
    }

    fn read(&self, out: &Target, format: GLenum, len: usize, into: &mut Vec<u8>) {
        into.resize(len, 0);
        unsafe {
            glBindFramebuffer(FRAMEBUFFER, out.fbo);
            glBindBuffer(PIXEL_PACK_BUFFER, self.pbo);
            glReadPixels(0, 0, out.w, out.h, format, UNSIGNED_BYTE, std::ptr::null_mut());
            if !self.mapped.is_null() && len <= self.mapped_len {
                let fence = glFenceSync(SYNC_GPU_COMMANDS_COMPLETE, 0);
                while glClientWaitSync(fence, SYNC_FLUSH_COMMANDS_BIT, 1_000_000_000) == TIMEOUT_EXPIRED {}
                glDeleteSync(fence);
                std::ptr::copy_nonoverlapping(self.mapped, into.as_mut_ptr(), len);
            } else {
                let p = glMapBufferRange(PIXEL_PACK_BUFFER, 0, len as isize, MAP_READ_BIT);
                if !p.is_null() {
                    std::ptr::copy_nonoverlapping(p.cast::<u8>(), into.as_mut_ptr(), len);
                    glUnmapBuffer(PIXEL_PACK_BUFFER);
                }
            }
            glBindBuffer(PIXEL_PACK_BUFFER, 0);
        }
    }

    /// Waits for the GPU to finish everything submitted.
    pub fn finish(&self) {
        unsafe { glFinish() };
    }

    /// The frame as BT.709 limited-range I420, read in place from mapped memory (valid until the
    /// next render). `None` when the compute path is unavailable.
    pub fn yuv420_mapped(&self) -> Option<&[u8]> {
        let root = self.root.as_ref()?;
        if self.yuv_mapped.is_null() {
            return None;
        }
        let p = &self.progs.yuv_compute;
        unsafe {
            glUseProgram(p.id);
            glActiveTexture(TEXTURE0);
            glBindTexture(TEXTURE_2D, root.tex);
            glUniform1i(p.loc("uFrame"), 0);
            glUniform2iv(p.loc("uSize"), 1, [root.w, root.h].as_ptr());
            glBindBufferBase(SHADER_STORAGE_BUFFER, 2, self.yuv_buf);
            glDispatchCompute((root.w as u32).div_ceil(64), (root.h as u32 / 2).div_ceil(8), 1);
            glMemoryBarrier(CLIENT_MAPPED_BUFFER_BARRIER_BIT);
            let fence = glFenceSync(SYNC_GPU_COMMANDS_COMPLETE, 0);
            while glClientWaitSync(fence, SYNC_FLUSH_COMMANDS_BIT, 1_000_000_000) == TIMEOUT_EXPIRED {}
            glDeleteSync(fence);
            Some(std::slice::from_raw_parts(self.yuv_mapped, (self.width * self.height * 3 / 2) as usize))
        }
    }

    /// The frame as BT.709 limited-range I420.
    pub fn yuv420(&self, into: &mut Vec<u8>) {
        if let Some(frame) = self.yuv420_mapped() {
            into.clear();
            into.extend_from_slice(frame);
            return;
        }
        // Without the compute path: a fragment pass into packed RGBA8 (or R8), read back.
        if let Some(out) = &self.out_yuv {
            let packed = out.w * 4 == self.width as i32;
            self.output(if packed { &self.progs.yuv_packed } else { &self.progs.yuv }, out);
            self.read(out, if packed { RGBA } else { RED }, (self.width * self.height * 3 / 2) as usize, into);
        }
    }

    /// The frame as straight-alpha RGBA8, dithered.
    pub fn rgba8(&self, into: &mut Vec<u8>) {
        if let Some(out) = &self.out_rgba {
            self.output(&self.progs.rgba, out);
            self.read(out, RGBA, (self.width * self.height * 4) as usize, into);
        }
    }
}
