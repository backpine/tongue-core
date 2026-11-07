//! The renderer: owns the frame, the layer stack, uploaded glyphs and images, and executes a
//! display list.
//!
//! Where the time goes, and what keeps it down:
//! - Ops are decoded first and planned: for every op, a pre-pass finds the biggest rect that a
//!   *later* opaque fill in the same layer covers completely (with its clips). Whatever the op
//!   would draw there is overwritten anyway, so it is skipped: the background under a card,
//!   a shadow under its own card, everything under a full-frame page at camera zoom. The
//!   output is identical, because those fills copy their color over every pixel of the rect.
//! - Convex fills (rounded rects, images, clips) are drawn row by row as spans: the solid
//!   middle of a row needs no coverage or clip math (see span.rs).
//! - Pixel math runs four lanes at a time (simd.rs).
//! - Layers take recycled buffers and track the rect they actually touched; blur and
//!   compositing only visit that rect, the color filter is applied while compositing, and an
//!   untouched layer costs nothing.
//! - Shadows of unrotated boxes are separable; only the corner zones need the full integral,
//!   and that is evaluated on a coarse grid (the shadow is smooth on the scale of sigma).

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use crate::clip::{self, Clip};
use crate::geom::{Affine, Homography, IRect};
use crate::image::Image;
use crate::layer::{self, Blend, Effects};
use crate::list::*;
use crate::math::{clampf, maxf, minf};
use crate::output;
use crate::paint::Paint;
use crate::path::{self, Seg, Verb};
use crate::rrect::{self, RRect};
use crate::shader::{ImageAxisShader, ImageMap, ImageShader, PaintShader, Shader};
use crate::simd::{blend, F4};
use crate::span::{self, Span};
use crate::surface::Surface;

struct Layer {
    surface: Surface,
    /// The rect this layer covers in a whole-frame render. In a band render the surface holds
    /// only the band's rows of it; anything whose result depends on where a rect starts (path
    /// coverage, shadow grids) is computed against this one, so bands match the whole frame.
    full: IRect,
    clips: Vec<Clip>,
    effects: Effects,
    /// Every pixel ever written in this layer is inside `dirty`.
    dirty: IRect,
    /// This layer's pixels per frame pixel: 1, or ½ for a blurred layer drawn at half
    /// resolution (and products of those when nested).
    scale: f32,
}

/// One decoded op.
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
    /// Pops a layer and multiplies its parent by its alpha (inverted: by one minus its alpha).
    PopMask { invert: bool },
}

impl Op {
    fn draws(&self) -> bool {
        matches!(self, Op::FillRRect { .. } | Op::StrokeRRect { .. } | Op::Shadow { .. } | Op::FillPath { .. } | Op::Glyphs { .. } | Op::Image { .. })
    }
}

/// Time spent per opcode in the last profiled render (native builds, or wasm built with the
/// `profile` feature).
#[derive(Default, Debug, Clone)]
pub struct Profile {
    /// (opcode, count, milliseconds)
    pub ops: Vec<(u32, u32, f64)>,
    /// Named sub-steps (blur, composite, …) in milliseconds.
    pub steps: Vec<(&'static str, f64)>,
    /// Every op: (index, opcode, milliseconds).
    pub each: Vec<(usize, u32, f64)>,
}

impl Profile {
    fn add(&mut self, op: u32, ms: f64) {
        match self.ops.iter_mut().find(|e| e.0 == op) {
            Some(e) => {
                e.1 += 1;
                e.2 += ms;
            }
            None => self.ops.push((op, 1, ms)),
        }
    }

    fn step(&mut self, name: &'static str, ms: f64) {
        match self.steps.iter_mut().find(|e| e.0 == name) {
            Some(e) => e.1 += ms,
            None => self.steps.push((name, ms)),
        }
    }
}

pub fn op_name(op: u32) -> &'static str {
    match op {
        OP_TRANSFORM => "transform",
        OP_FILL_RRECT => "fill_rrect",
        OP_STROKE_RRECT => "stroke_rrect",
        OP_SHADOW_RRECT => "shadow_rrect",
        OP_FILL_PATH => "fill_path",
        OP_GLYPHS => "glyphs",
        OP_IMAGE => "image",
        OP_PUSH_CLIP => "push_clip",
        OP_POP_CLIP => "pop_clip",
        OP_PUSH_LAYER => "push_layer",
        OP_POP_LAYER => "pop_layer",
        OP_POP_MASK => "pop_mask",
        _ => "other",
    }
}

fn opcode(op: &Op) -> u32 {
    match op {
        Op::Transform(_) => OP_TRANSFORM,
        Op::FillRRect { .. } => OP_FILL_RRECT,
        Op::StrokeRRect { .. } => OP_STROKE_RRECT,
        Op::Shadow { .. } => OP_SHADOW_RRECT,
        Op::FillPath { .. } => OP_FILL_PATH,
        Op::Glyphs { .. } => OP_GLYPHS,
        Op::Image { .. } => OP_IMAGE,
        Op::PushClip { .. } => OP_PUSH_CLIP,
        Op::PopClip => OP_POP_CLIP,
        Op::PushLayer { .. } => OP_PUSH_LAYER,
        Op::PopLayer { .. } => OP_POP_LAYER,
        Op::PopMask { .. } => OP_POP_MASK,
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn now_ms() -> f64 {
    static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    START.get_or_init(std::time::Instant::now).elapsed().as_secs_f64() * 1000.0
}

#[cfg(all(target_arch = "wasm32", feature = "profile"))]
fn now_ms() -> f64 {
    #[link(wasm_import_module = "env")]
    extern "C" {
        fn now() -> f64;
    }
    unsafe { now() }
}

#[cfg(all(target_arch = "wasm32", not(feature = "profile")))]
fn now_ms() -> f64 {
    0.0
}

pub struct Renderer {
    /// When set, `render` records time per opcode here.
    pub profile: Option<Profile>,
    width: u32,
    height: u32,
    layers: Vec<Layer>,
    /// The transform as the list set it (frame coordinates), and as applied in the current layer.
    raw: Affine,
    transform: Affine,
    /// Shared with the band workers (copy-on-write when a glyph or image is added).
    glyphs: Arc<HashMap<u64, Vec<Verb>>>,
    images: Arc<HashMap<u32, Arc<Image>>>,
    segs: Vec<Seg>,
    acc: Vec<f32>,
    cov: Vec<f32>,
    /// Zeroed layer buffers waiting to be reused.
    pool: Vec<Vec<f32>>,
    blur_a: Vec<f32>,
    blur_b: Vec<f32>,
    blur_sum: Vec<f32>,
    rgba: Vec<u8>,
    rgba_fresh: bool,
    yuv: Vec<u8>,
    png: Vec<u8>,
    /// Intra-frame threads (native builds); 1 renders on the calling thread.
    threads: usize,
    /// Rows per band: 0 renders the whole frame at once (unless threads > 1), a negative value
    /// picks the height from the frame width, a positive one is the height.
    band_rows: i64,
    /// Set while this renderer is a band worker: the frame's shared, band-independent results.
    cache: Option<Arc<FrameCache>>,
    /// The index of the op being executed (keys the frame cache).
    op_index: usize,
    /// Band workers, one per thread, kept between frames for their buffers.
    workers: Vec<Renderer>,
}

/// What every band of one frame shares: results that do not depend on the band, computed once
/// (by whichever band needs them first) so every band uses the very same values.
struct FrameCache {
    /// Path and glyph coverage per op: per path (or per glyph of a run) the rect it was computed
    /// over and the coverage, or an error.
    coverage: Vec<OnceLock<Result<Vec<(IRect, Vec<f32>)>, (i32, String)>>>,
    /// Corner grids and column profiles of axis-aligned shadows, per op.
    shadows: Vec<OnceLock<ShadowPre>>,
    /// Layers whose composite reads beyond the pixel it writes (blurred or projective), rendered
    /// whole before the bands, keyed by their PUSH_LAYER: the matching POP_LAYER and the layer.
    globals: Vec<Option<(usize, Finished)>>,
}

/// A layer drawn and blurred, ready to composite.
struct Finished {
    layer: Layer,
    touched: IRect,
    ratio: f32,
    opacity: f32,
}

struct ShadowPre {
    grids: Vec<Grid>,
    cols: Vec<(f32, f32)>,
}

/// Where a band's pixels go once it is drawn.
enum BandOut<'a> {
    /// Its rows of the I420 planes.
    Yuv(&'a mut [u8], &'a mut [u8], &'a mut [u8]),
    /// Its rows of the whole-frame float surface.
    Surface(&'a mut [f32]),
}

const MAX_SIDE: u32 = 16384;
const NO_EFFECTS: Effects = Effects { opacity: 1.0, brightness: 1.0, saturate: 1.0, blur: 0.0, contrast: 1.0, hue_cos: 1.0, hue_sin: 0.0, blend: Blend::Normal };
const POOL: usize = 6;

fn key(font: u32, glyph: u32) -> u64 {
    ((font as u64) << 32) | glyph as u64
}

/// Text coverage gets a mild contrast lift so small type reads like browser text instead of
/// looking thin and grey.
#[inline(always)]
fn text_boost(c: f32) -> f32 {
    c * (1.3 - 0.3 * c)
}

/// Clamps an op's device box to what the layer and its clips can show, and records it as
/// touched.
fn visible(layer: &mut Layer, bbox: IRect) -> IRect {
    let b = bbox.intersect(&layer.surface.rect).intersect(&clip::bounds(&layer.clips));
    if !b.is_empty() {
        layer.dirty = layer.dirty.union(&b);
    }
    b
}

/// `visible` against the layer's whole-frame rect, without marking anything touched: the rect
/// a whole-frame render would use for this op.
fn visible_full(layer: &Layer, bbox: IRect) -> IRect {
    let b = bbox.intersect(&layer.full).intersect(&clip::bounds(&layer.clips));
    if b.is_empty() {
        IRect::EMPTY
    } else {
        b
    }
}

/// Coverage of a rounded rect at a local point, through a transform of `scale`.
#[inline(always)]
fn rrect_cov(rr: &RRect, lx: f32, ly: f32, scale: f32, px: f32) -> f32 {
    if rr.surely_inside(lx, ly, px) {
        1.0
    } else {
        clampf(0.5 - rr.sd(lx, ly) * scale, 0.0, 1.0)
    }
}

/// `m` followed by a uniform scale (frame pixels → a scaled layer's pixels).
fn scaled(m: &Affine, s: f32) -> Affine {
    if s == 1.0 {
        *m
    } else {
        m.then(&Affine { a: s, b: 0.0, c: 0.0, d: s, e: 0.0, f: 0.0 })
    }
}

/// A rect of frame pixels in a layer of scale `s`, rounded inward (holes must stay conservative).
fn scale_rect_inward(r: &IRect, s: f32) -> IRect {
    if s == 1.0 || r.is_empty() {
        return *r;
    }
    let out = IRect::new((r.x0 as f32 * s).ceil() as i32, (r.y0 as f32 * s).ceil() as i32, (r.x1 as f32 * s).floor() as i32, (r.y1 as f32 * s).floor() as i32);
    if out.is_empty() {
        IRect::EMPTY
    } else {
        out
    }
}

/// The 3×3 product `a·b` (row-major).
fn mul3(a: &[f32; 9], b: &[f32; 9]) -> [f32; 9] {
    let mut out = [0.0f32; 9];
    for i in 0..3 {
        for j in 0..3 {
            out[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
        }
    }
    out
}

/// The parts of `lo..hi` on row `y` outside `hole` (at most two runs; empty runs have lo ≥ hi).
#[inline(always)]
fn outside(hole: &IRect, y: i32, lo: i32, hi: i32) -> [(i32, i32); 2] {
    if y < hole.y0 || y >= hole.y1 || hole.x1 <= lo || hole.x0 >= hi {
        return [(lo, hi), (0, 0)];
    }
    [(lo, hole.x0.max(lo)), (hole.x1.min(hi), hi)]
}

/// The layer color filter (brightness, contrast, saturation around Rec. 709 luma, then the hue
/// rotation), applied to one premultiplied pixel. Each step is linear in rgb for a fixed alpha, so
/// it works on premultiplied values; the result stays in 0..=alpha.
#[inline(always)]
fn filter(c: F4, bright: F4, fx: &Effects) -> F4 {
    let (contrast, saturate, hc, hs) = (fx.contrast, fx.saturate, fx.hue_cos, fx.hue_sin);
    if saturate == 1.0 && contrast == 1.0 && hc == 1.0 && hs == 0.0 {
        return c.mul(bright);
    }
    let [r, g, b, a] = c.lanes();
    let (mut r, mut g, mut b) = (r * fx.brightness, g * fx.brightness, b * fx.brightness);
    if contrast != 1.0 {
        let mid = 0.5 * a;
        r = (r - mid) * contrast + mid;
        g = (g - mid) * contrast + mid;
        b = (b - mid) * contrast + mid;
    }
    if saturate != 1.0 {
        let l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = l + (r - l) * saturate;
        g = l + (g - l) * saturate;
        b = l + (b - l) * saturate;
    }
    if hc != 1.0 || hs != 0.0 {
        // The hue rotation matrix from the CSS filter spec.
        let (r0, g0, b0) = (r, g, b);
        r = r0 * (0.213 + hc * 0.787 - hs * 0.213) + g0 * (0.715 - hc * 0.715 - hs * 0.715) + b0 * (0.072 - hc * 0.072 + hs * 0.928);
        g = r0 * (0.213 - hc * 0.213 + hs * 0.143) + g0 * (0.715 + hc * 0.285 + hs * 0.140) + b0 * (0.072 - hc * 0.072 - hs * 0.283);
        b = r0 * (0.213 - hc * 0.213 - hs * 0.787) + g0 * (0.715 - hc * 0.715 + hs * 0.715) + b0 * (0.072 + hc * 0.928 + hs * 0.072);
    }
    let keep = |v: f32| minf(maxf(v, 0.0), a);
    F4::new([keep(r), keep(g), keep(b), a])
}

/// Fills a convex shape. `shape` gives coverage at a local point; `shader` the color. Each row
/// splits into partial edge pixels and a solid middle drawn without coverage or clip math;
/// pixels in `hole` are left for the opaque fill that will cover them.
fn fill_convex<S: Shader>(layer: &mut Layer, bbox: IRect, inv: &Affine, shape: impl Fn(f32, f32) -> f32, shader: &mut S, hole: &IRect) {
    let bbox = visible(layer, bbox);
    if bbox.is_empty() || hole.contains(&bbox) {
        return;
    }
    let solid = shader.solid();
    let clips = &layer.clips;
    let surface = &mut layer.surface;
    for y in bbox.y0..bbox.y1 {
        let fy = y as f32 + 0.5;
        let at = |x: i32| {
            let (lx, ly) = inv.apply(x as f32 + 0.5, fy);
            shape(lx, ly)
        };
        let s = span::scan(bbox.x0, bbox.x1, &at);
        if s.is_empty() {
            continue;
        }
        let c = span::clip_row(clips, fy, s.lo, s.hi);
        let sp = s.intersect(&c);
        if sp.is_empty() {
            continue;
        }
        shader.row(y, fy);
        let shader = &*shader;
        let edge = |x: i32, p: &mut [f32]| {
            let fx = x as f32 + 0.5;
            let mut cov = if s.solid(x) { 1.0 } else { at(x) };
            if cov <= 0.0 {
                return;
            }
            if !c.solid(x) {
                cov *= clip::coverage(clips, fx, fy);
                if cov <= 0.0 {
                    return;
                }
            }
            blend(p, solid.unwrap_or_else(|| shader.color(x, fx)), cov);
        };
        for (lo, hi) in outside(hole, y, sp.lo, sp.hi) {
            if lo >= hi {
                continue;
            }
            let a = sp.solid_lo.max(lo).min(hi);
            let b = sp.solid_hi.max(a).min(hi);
            let row = surface.row(y, lo, hi);
            let (left, rest) = row.split_at_mut(((a - lo) * 4) as usize);
            let (middle, right) = rest.split_at_mut(((b - a) * 4) as usize);
            for (i, p) in left.chunks_exact_mut(4).enumerate() {
                edge(lo + i as i32, p);
            }
            match solid {
                Some(k) if k.a() >= 1.0 => {
                    for p in middle.chunks_exact_mut(4) {
                        k.store(p);
                    }
                }
                Some(k) => {
                    for p in middle.chunks_exact_mut(4) {
                        blend(p, k, 1.0);
                    }
                }
                None => shader.blend_row(a, middle),
            }
            for (i, p) in right.chunks_exact_mut(4).enumerate() {
                edge(b + i as i32, p);
            }
        }
    }
}

/// Blends a coverage buffer (computed over `rect`) with a paint, on rows `rows.0..rows.1`.
#[allow(clippy::too_many_arguments)]
fn composite_coverage(layer: &mut Layer, rect: IRect, cov: &[f32], paint: &Paint, inv: &Affine, text: bool, hole: &IRect, rows: (i32, i32)) {
    let w = rect.width();
    let solid = paint.solid().map(F4::new);
    let clips = &layer.clips;
    let surface = &mut layer.surface;
    for y in rows.0.max(rect.y0)..rows.1.min(rect.y1) {
        let fy = y as f32 + 0.5;
        let start = (y - rect.y0) as usize * w;
        let cov_row = match cov.get(start..start + w) {
            Some(r) => r,
            None => continue,
        };
        let c = span::clip_row(clips, fy, rect.x0, rect.x1);
        if c.is_empty() {
            continue;
        }
        let in_hole = y >= hole.y0 && y < hole.y1;
        let row = surface.row(y, rect.x0, rect.x1);
        for ((i, p), &c0) in row.chunks_exact_mut(4).enumerate().zip(cov_row) {
            let mut k = c0;
            if k <= 0.0 {
                continue;
            }
            let x = rect.x0 + i as i32;
            if x < c.lo || x >= c.hi || (in_hole && x >= hole.x0 && x < hole.x1) {
                continue;
            }
            if text {
                k = text_boost(k);
            }
            let fx = x as f32 + 0.5;
            if !c.solid(x) {
                k *= clip::coverage(clips, fx, fy);
                if k <= 0.0 {
                    continue;
                }
            }
            let color = match solid {
                Some(s) => s,
                None => {
                    let (lx, ly) = inv.apply(fx, fy);
                    F4::new(paint.at(lx, ly))
                }
            };
            blend(p, color, k);
        }
    }
}

/// Values of a smooth function sampled on a coarse grid over `rect`, bilinearly interpolated.
struct Grid {
    rect: IRect,
    step: i32,
    nx: usize,
    v: Vec<f32>,
}

impl Grid {
    fn new(rect: IRect, step: i32, f: impl Fn(f32, f32) -> f32) -> Grid {
        let nx = rect.width() / step as usize + 2;
        let ny = rect.height() / step as usize + 2;
        let mut v = Vec::with_capacity(nx * ny);
        for j in 0..ny {
            for i in 0..nx {
                v.push(f((rect.x0 + i as i32 * step) as f32 + 0.5, (rect.y0 + j as i32 * step) as f32 + 0.5));
            }
        }
        Grid { rect, step, nx, v }
    }

    #[inline(always)]
    fn at(&self, x: i32, y: i32) -> Option<f32> {
        let r = &self.rect;
        if x < r.x0 || x >= r.x1 || y < r.y0 || y >= r.y1 {
            return None;
        }
        let inv = 1.0 / self.step as f32;
        let gx = (x - r.x0) as f32 * inv;
        let gy = (y - r.y0) as f32 * inv;
        let (i, j) = (gx as usize, gy as usize);
        let (tx, ty) = (gx - i as f32, gy - j as f32);
        let a = *self.v.get(j * self.nx + i)?;
        let b = *self.v.get(j * self.nx + i + 1)?;
        let c = *self.v.get((j + 1) * self.nx + i)?;
        let d = *self.v.get((j + 1) * self.nx + i + 1)?;
        let top = a + (b - a) * tx;
        let bot = c + (d - c) * tx;
        Some(top + (bot - top) * ty)
    }
}

impl Default for Renderer {
    fn default() -> Self {
        Renderer::new()
    }
}

/// The device pixels a transformed rounded rect covers completely, when the transform is
/// axis-aligned; `None` otherwise. Conservative by one pixel.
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

fn area(r: &IRect) -> i64 {
    r.width() as i64 * r.height() as i64
}

/// Holes: for every op, the biggest device rect that a later opaque fill in the same layer
/// covers completely, so the op can leave it alone; `clear` is the same for the frame's
/// clear color.
struct Plan {
    holes: Vec<IRect>,
    clear: IRect,
}

fn plan(ops: &[Op]) -> Plan {
    // Forward: the rect each opaque solid fill covers with coverage exactly 1, inside its clips.
    let mut cover = vec![IRect::EMPTY; ops.len()];
    let mut t = Affine::IDENTITY;
    let mut clips: Vec<Vec<Option<IRect>>> = vec![Vec::new()];
    for (i, op) in ops.iter().enumerate() {
        match op {
            Op::Transform(m) => t = *m,
            Op::PushClip { rect, radius } => {
                if let Some(c) = clips.last_mut() {
                    c.push(solid_device_rect(&t, rect, *radius));
                }
            }
            Op::PopClip => {
                if let Some(c) = clips.last_mut() {
                    c.pop();
                }
            }
            Op::PushLayer { .. } => clips.push(Vec::new()),
            Op::PopLayer { .. } | Op::PopMask { .. } => {
                clips.pop();
                if clips.is_empty() {
                    clips.push(Vec::new());
                }
            }
            Op::FillRRect { rect, radii, paint: Paint::Solid(c) } if c[3] >= 1.0 => {
                let r = radii[0].max(radii[1]).max(radii[2]).max(radii[3]);
                if let Some(mut d) = solid_device_rect(&t, rect, r) {
                    for cl in clips.last().map(|v| v.as_slice()).unwrap_or(&[]) {
                        d = match cl {
                            Some(cr) => d.intersect(cr),
                            None => IRect::EMPTY,
                        };
                    }
                    if !d.is_empty() {
                        cover[i] = d;
                    }
                }
            }
            _ => {}
        }
    }
    // Backward: carry the biggest cover seen so far, per layer.
    let mut holes = vec![IRect::EMPTY; ops.len()];
    let mut best: Vec<IRect> = vec![IRect::EMPTY];
    for i in (0..ops.len()).rev() {
        let top = best.last().copied().unwrap_or(IRect::EMPTY);
        match &ops[i] {
            // Going backwards, a layer's end is where its content starts: a fresh scope. The
            // composite itself draws into the parent, so it gets the parent's hole.
            Op::PopLayer { .. } => {
                holes[i] = top;
                best.push(IRect::EMPTY);
            }
            // A mask rewrites its parent, so nothing may be skipped for it; it is its own scope.
            Op::PopMask { .. } => best.push(IRect::EMPTY),
            Op::PushLayer { .. } => {
                best.pop();
                if best.is_empty() {
                    best.push(IRect::EMPTY);
                }
            }
            op if op.draws() => {
                holes[i] = top;
                if area(&cover[i]) > area(&top) {
                    if let Some(b) = best.last_mut() {
                        *b = cover[i];
                    }
                }
            }
            _ => {}
        }
    }
    Plan { holes, clear: best.first().copied().unwrap_or(IRect::EMPTY) }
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
                if rule > 1 {
                    return Err(Fail::new(E_VALUE, format!("unknown fill rule {rule} at byte {at}")));
                }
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
                let mode = r.u32()?;
                let projective = match mode {
                    0 => None,
                    1 => {
                        let mut m = [0.0f32; 9];
                        for v in &mut m {
                            *v = r.f32()?;
                        }
                        Some(Homography { m })
                    }
                    _ => return Err(Fail::new(E_VALUE, format!("unknown POP_LAYER mode {mode} at byte {at}"))),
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

impl Renderer {
    pub fn new() -> Renderer {
        Renderer {
            profile: None,
            width: 0,
            height: 0,
            layers: Vec::new(),
            raw: Affine::IDENTITY,
            transform: Affine::IDENTITY,
            glyphs: Arc::new(HashMap::new()),
            images: Arc::new(HashMap::new()),
            segs: Vec::new(),
            acc: Vec::new(),
            cov: Vec::new(),
            pool: Vec::new(),
            blur_a: Vec::new(),
            blur_b: Vec::new(),
            blur_sum: Vec::new(),
            rgba: Vec::new(),
            rgba_fresh: false,
            yuv: Vec::new(),
            png: Vec::new(),
            threads: 1,
            band_rows: 0,
            cache: None,
            op_index: 0,
            workers: Vec::new(),
        }
    }

    pub fn init(&mut self, width: u32, height: u32) -> Result<(), Fail> {
        if width == 0 || height == 0 || width > MAX_SIDE || height > MAX_SIDE {
            return Err(Fail::new(E_VALUE, format!("unsupported surface size {width}x{height}")));
        }
        self.width = width;
        self.height = height;
        let rect = IRect::new(0, 0, width as i32, height as i32);
        self.layers = vec![Layer { surface: Surface::new(rect), full: rect, clips: Vec::new(), effects: NO_EFFECTS, dirty: IRect::EMPTY, scale: 1.0 }];
        // The frame's output buffers, sized (and their memory touched) once, so the first frame
        // does not pay for growing them.
        self.rgba.resize((width * height * 4) as usize, 0);
        self.yuv.resize((width * height * 3 / 2) as usize, 0);
        self.rgba_fresh = false;
        Ok(())
    }

    pub fn define_glyph(&mut self, font: u32, glyph: u32, bytes: &[u8]) -> Result<(), Fail> {
        let verbs = Reader::new(bytes).verbs()?;
        Arc::make_mut(&mut self.glyphs).insert(key(font, glyph), verbs);
        Ok(())
    }

    pub fn has_glyph(&self, font: u32, glyph: u32) -> bool {
        self.glyphs.contains_key(&key(font, glyph))
    }

    pub fn load_image(&mut self, id: u32, bytes: &[u8]) -> Result<(), Fail> {
        let image = Image::from_bytes(bytes).map_err(|m| Fail::new(E_VALUE, m))?;
        Arc::make_mut(&mut self.images).insert(id, Arc::new(image));
        Ok(())
    }

    pub fn has_image(&self, id: u32) -> bool {
        self.images.contains_key(&id)
    }

    fn top(&mut self) -> Result<&mut Layer, Fail> {
        self.layers.last_mut().ok_or_else(|| Fail::new(E_STATE, "call init before render"))
    }

    pub fn render(&mut self, bytes: &[u8]) -> Result<(), Fail> {
        let (clear, ops) = self.parse(bytes)?;
        let plan = plan(&ops);
        self.rgba_fresh = false;
        if self.threads <= 1 && self.band_rows == 0 {
            return self.render_whole(&ops, &plan, clear);
        }
        // In bands, then copied into the frame surface (for rgba8, png and yuv420 afterwards).
        let rows = self.rows_per_band();
        let w = self.width as usize;
        let Renderer { layers, .. } = self;
        let root = layers.first_mut().ok_or_else(|| Fail::new(E_STATE, "call init before render"))?;
        let mut px = std::mem::take(&mut root.surface.px);
        let outs: Vec<BandOut> = px.chunks_mut(rows * w * 4).map(BandOut::Surface).collect();
        let result = self.render_bands(&ops, &plan, clear, rows, outs);
        if let Some(root) = self.layers.first_mut() {
            root.surface.px = px;
        }
        result
    }

    /// Renders a display list and converts it to I420 in `dst`. With threads or bands set, each
    /// band is converted while it is still in cache and the whole float frame never exists.
    pub fn render_yuv420(&mut self, bytes: &[u8], dst: &mut [u8]) -> Result<(), Fail> {
        if self.threads <= 1 && self.band_rows == 0 {
            self.render(bytes)?;
            return self.yuv420_into(dst);
        }
        let (clear, ops) = self.parse(bytes)?;
        let plan = plan(&ops);
        self.rgba_fresh = false;
        let (w, h) = (self.width as usize, self.height as usize);
        if w % 2 != 0 || h % 2 != 0 || dst.len() != w * h * 3 / 2 {
            return Err(Fail::new(E_VALUE, format!("yuv420 needs an even frame and a buffer of {} bytes, got {}", w * h * 3 / 2, dst.len())));
        }
        let rows = self.rows_per_band();
        let (ys, chroma) = dst.split_at_mut(w * h);
        let (us, vs) = chroma.split_at_mut((w / 2) * (h / 2));
        let cw = w / 2;
        let outs: Vec<BandOut> = ys.chunks_mut(rows * w).zip(us.chunks_mut(rows / 2 * cw).zip(vs.chunks_mut(rows / 2 * cw))).map(|(y, (u, v))| BandOut::Yuv(y, u, v)).collect();
        self.render_bands(&ops, &plan, clear, rows, outs)
    }

    /// One line per op of a display list (for debugging band renders).
    pub fn describe(&mut self, bytes: &[u8]) -> Result<Vec<String>, Fail> {
        let (_, ops) = self.parse(bytes)?;
        Ok(ops
            .iter()
            .map(|op| match op {
                Op::Transform(m) => format!("transform {:.3} {:.3} {:.3} {:.3} {:.1} {:.1}", m.a, m.b, m.c, m.d, m.e, m.f),
                Op::PushLayer { rect, effects } => format!("push_layer {rect:?} {effects:?}"),
                Op::PopLayer { projective } => format!("pop_layer projective={}", projective.is_some()),
                Op::PopMask { invert } => format!("pop_mask invert={invert}"),
                Op::PushClip { rect, radius } => format!("push_clip {rect:?} r={radius}"),
                other => op_name(opcode(other)).to_string(),
            })
            .collect())
    }

    /// Banding: 0 renders whole frames (the default), a negative value bands with a height
    /// picked so a band's float pixels fit in a core's L2, a positive one is the band height
    /// (rounded up to even). Bands are byte-identical to whole frames, and much kinder to
    /// memory bandwidth when every core is rendering.
    pub fn set_bands(&mut self, rows: i64) {
        self.band_rows = if rows > 0 { rows + rows % 2 } else { rows };
    }

    fn rows_per_band(&self) -> usize {
        if self.band_rows > 0 {
            return self.band_rows as usize;
        }
        // ~384 KB of float pixels per band.
        let rows = (384 * 1024) / (self.width.max(1) as usize * 16);
        (rows.clamp(8, 256) / 2) * 2
    }

    /// Reads the header and decodes the ops.
    fn parse(&mut self, bytes: &[u8]) -> Result<([f32; 4], Vec<Op>), Fail> {
        let mut r = Reader::new(bytes);
        if r.u32()? != MAGIC {
            return Err(Fail::new(E_HEADER, "not a tongue display list (bad magic)"));
        }
        let version = r.u32()?;
        if version != VERSION {
            return Err(Fail::new(E_HEADER, format!("display list version {version}, raster speaks {VERSION}")));
        }
        let (w, h) = (r.u32()?, r.u32()?);
        if w != self.width || h != self.height {
            return Err(Fail::new(E_HEADER, format!("display list is {w}x{h} but the surface is {}x{}", self.width, self.height)));
        }
        let clear = r.color()?;
        let ops = decode(&mut r)?;
        if !r.at_end() {
            return Err(Fail::new(E_VALUE, format!("{} stray bytes after END", bytes.len() - r.offset())));
        }
        Ok((clear, ops))
    }

    /// The whole frame on this thread, into the frame surface.
    fn render_whole(&mut self, ops: &[Op], plan: &Plan, clear: [f32; 4]) -> Result<(), Fail> {
        self.layers.truncate(1);
        self.raw = Affine::IDENTITY;
        self.transform = Affine::IDENTITY;
        let frame = IRect::new(0, 0, self.width as i32, self.height as i32);
        {
            let root = self.top()?;
            root.clips.clear();
            root.dirty = IRect::EMPTY;
            // When an opaque fill will overwrite every pixel, clearing first is wasted.
            if !plan.clear.contains(&frame) {
                root.surface.clear(clear);
            }
        }
        if let Some(p) = &mut self.profile {
            p.ops.clear();
            p.steps.clear();
            p.each.clear();
        }
        for (i, (op, hole)) in ops.iter().zip(&plan.holes).enumerate() {
            let started = if self.profile.is_some() { now_ms() } else { 0.0 };
            self.op_index = i;
            self.execute(op, hole)?;
            if let Some(p) = &mut self.profile {
                let ms = now_ms() - started;
                p.add(opcode(op), ms);
                p.each.push((i, opcode(op), ms));
            }
        }
        if self.layers.len() != 1 {
            return Err(Fail::new(E_BALANCE, format!("{} layer(s) still open at END", self.layers.len() - 1)));
        }
        if !self.top()?.clips.is_empty() {
            return Err(Fail::new(E_BALANCE, "clips still pushed at END"));
        }
        Ok(())
    }

    /// The frame in bands of `rows` rows, on `threads` workers. Layers whose composite reads
    /// beyond the pixel it writes are drawn whole first; everything else runs per band.
    fn render_bands(&mut self, ops: &[Op], plan: &Plan, clear: [f32; 4], rows: usize, outs: Vec<BandOut>) -> Result<(), Fail> {
        let globals = self.draw_globals(ops, plan)?;
        let cache = Arc::new(FrameCache { coverage: ops.iter().map(|_| OnceLock::new()).collect(), shadows: ops.iter().map(|_| OnceLock::new()).collect(), globals });
        let threads = self.threads.max(1);
        while self.workers.len() < threads {
            self.workers.push(Renderer::new());
        }
        let (w, h) = (self.width, self.height);
        for worker in &mut self.workers {
            worker.width = w;
            worker.height = h;
            worker.glyphs = Arc::clone(&self.glyphs);
            worker.images = Arc::clone(&self.images);
            worker.cache = Some(Arc::clone(&cache));
        }
        let jobs: Vec<(IRect, BandOut)> = outs.into_iter().enumerate().map(|(i, out)| {
            let y0 = (i * rows) as i32;
            (IRect::new(0, y0, w as i32, (y0 + rows as i32).min(h as i32)), out)
        }).collect();
        let queue = Mutex::new(jobs.into_iter());
        let run = |worker: &mut Renderer| -> Result<(), Fail> {
            loop {
                let job = match queue.lock() {
                    Ok(mut q) => q.next(),
                    Err(_) => return Err(Fail::new(E_STATE, "band queue poisoned")),
                };
                let Some((band, out)) = job else { return Ok(()) };
                worker.draw_band(ops, plan, clear, band)?;
                let surface = &worker.layers[0].surface;
                match out {
                    BandOut::Yuv(y, u, v) => {
                        if !output::yuv420_planes(surface, y, u, v) {
                            return Err(Fail::new(E_VALUE, "band does not fit its yuv rows"));
                        }
                    }
                    BandOut::Surface(px) => match surface.px.get(..px.len()) {
                        Some(src) => px.copy_from_slice(src),
                        None => return Err(Fail::new(E_VALUE, "band does not fit its frame rows")),
                    },
                }
            }
        };
        let run = &run;
        let results: Vec<Result<(), Fail>> = if threads == 1 {
            self.workers.iter_mut().take(1).map(run).collect()
        } else {
            std::thread::scope(|s| {
                let handles: Vec<_> = self.workers.iter_mut().take(threads).map(|worker| s.spawn(move || run(worker))).collect();
                handles.into_iter().map(|h| h.join().unwrap_or_else(|_| Err(Fail::new(E_STATE, "band worker panicked")))).collect()
            })
        };
        // Release the shared state so glyphs and images can be added without copying, and take
        // the pre-drawn layers' buffers back.
        for worker in &mut self.workers {
            worker.cache = None;
            worker.glyphs = Arc::new(HashMap::new());
            worker.images = Arc::new(HashMap::new());
        }
        if let Ok(cache) = Arc::try_unwrap(cache) {
            for (_, fin) in cache.globals.into_iter().flatten() {
                self.recycle(fin);
            }
        }
        results.into_iter().collect::<Result<Vec<()>, Fail>>().map(|_| ())
    }

    /// Draws (and blurs) every outermost layer that needs its whole self to composite: blurred
    /// ones, and ones mapped projectively. Returns them keyed by their PUSH_LAYER index.
    fn draw_globals(&mut self, ops: &[Op], plan: &Plan) -> Result<Vec<Option<(usize, Finished)>>, Fail> {
        let mut globals: Vec<Option<(usize, Finished)>> = ops.iter().map(|_| None).collect();
        let mut pushes = Vec::new();
        let mut pop_of = vec![usize::MAX; ops.len()];
        for (i, op) in ops.iter().enumerate() {
            match op {
                Op::PushLayer { .. } => pushes.push(i),
                Op::PopLayer { .. } | Op::PopMask { .. } => {
                    if let Some(p) = pushes.pop() {
                        pop_of[p] = i;
                    }
                }
                _ => {}
            }
        }
        let needs_whole = |i: usize| match (ops.get(i), ops.get(pop_of[i])) {
            (Some(Op::PushLayer { effects, .. }), Some(Op::PopLayer { projective })) => effects.blur > 0.0 || projective.is_some(),
            _ => false,
        };
        let saved = std::mem::take(&mut self.layers);
        let mut raw = Affine::IDENTITY;
        let mut k = 0;
        let mut result = Ok(());
        while k < ops.len() {
            match &ops[k] {
                Op::Transform(m) => raw = *m,
                Op::PushLayer { .. } if pop_of[k] != usize::MAX && needs_whole(k) => {
                    let end = pop_of[k];
                    // As in a whole-frame render: the parent has scale 1 (only flat layers enclose
                    // this one) and no clips reach into a layer.
                    let none = IRect::EMPTY;
                    self.layers = vec![Layer { surface: Surface::new(none), full: none, clips: Vec::new(), effects: NO_EFFECTS, dirty: none, scale: 1.0 }];
                    self.raw = raw;
                    self.transform = raw;
                    for m in k..end {
                        self.op_index = m;
                        if let Err(f) = self.execute(&ops[m], &plan.holes[m]) {
                            result = Err(f);
                            break;
                        }
                    }
                    raw = self.raw;
                    if result.is_err() {
                        break;
                    }
                    match self.layers.pop() {
                        Some(layer) if self.layers.len() == 1 && layer.clips.is_empty() => {
                            let fin = self.finish_layer(layer, 1.0);
                            globals[k] = Some((end, fin));
                        }
                        _ => {
                            result = Err(Fail::new(E_BALANCE, "unbalanced layer"));
                            break;
                        }
                    }
                    k = end + 1;
                    continue;
                }
                _ => {}
            }
            k += 1;
        }
        self.layers = saved;
        result.map(|_| globals)
    }

    /// One band of the frame into this worker's band surface (frame rows `band.y0..band.y1`).
    fn draw_band(&mut self, ops: &[Op], plan: &Plan, clear: [f32; 4], band: IRect) -> Result<(), Fail> {
        let cache = self.cache.clone().ok_or_else(|| Fail::new(E_STATE, "band worker without a frame"))?;
        let frame = IRect::new(0, 0, self.width as i32, self.height as i32);
        // The band surface reuses the last one's buffer; it is cleared or fully overwritten.
        let px = self.layers.drain(..).next().map(|l| l.surface.px).unwrap_or_default();
        self.layers = vec![Layer { surface: Surface::with_buffer(band, px), full: frame, clips: Vec::new(), effects: NO_EFFECTS, dirty: IRect::EMPTY, scale: 1.0 }];
        if !plan.clear.contains(&frame) {
            self.top()?.surface.clear(clear);
        }
        self.raw = Affine::IDENTITY;
        self.transform = Affine::IDENTITY;
        let mut k = 0;
        while k < ops.len() {
            if let Some((end, fin)) = cache.globals.get(k).and_then(|g| g.as_ref()) {
                // Drawn whole already: keep the transform the list set inside it, composite it.
                for op in ops.get(k + 1..*end).unwrap_or(&[]) {
                    if let Op::Transform(m) = op {
                        self.raw = *m;
                    }
                }
                let projective = match ops.get(*end) {
                    Some(Op::PopLayer { projective }) => *projective,
                    _ => None,
                };
                let parent_scale = self.scale_of();
                self.transform = scaled(&self.raw, parent_scale);
                let hole = scale_rect_inward(&plan.holes[*end], parent_scale);
                let parent = self.top()?;
                composite_finished(parent, fin, projective, &hole, parent_scale);
                k = end + 1;
                continue;
            }
            self.op_index = k;
            self.execute(&ops[k], &plan.holes[k])?;
            k += 1;
        }
        if self.layers.len() != 1 {
            return Err(Fail::new(E_BALANCE, format!("{} layer(s) still open at END", self.layers.len() - 1)));
        }
        if !self.top()?.clips.is_empty() {
            return Err(Fail::new(E_BALANCE, "clips still pushed at END"));
        }
        Ok(())
    }

    /// The current layer's scale (layer pixels per frame pixel).
    fn scale_of(&self) -> f32 {
        self.layers.last().map_or(1.0, |l| l.scale)
    }

    fn execute(&mut self, op: &Op, hole: &IRect) -> Result<(), Fail> {
        // Holes are planned in frame pixels; inside a half-resolution layer they shrink with it.
        let frame_hole = *hole;
        let scaled_hole = scale_rect_inward(hole, self.scale_of());
        let hole = &scaled_hole;
        match op {
            Op::Transform(m) => {
                self.raw = *m;
                self.transform = scaled(m, self.scale_of());
                Ok(())
            }
            Op::FillRRect { rect, radii, paint } => self.fill_rrect(*rect, *radii, paint, hole),
            Op::StrokeRRect { rect, radii, width, paint } => self.stroke_rrect(*rect, *radii, *width, paint, hole),
            Op::Shadow { rect, radius, sigma, color } => self.shadow_rrect(*rect, *radius, *sigma, *color, hole),
            Op::FillPath { even_odd, paint, verbs } => self.fill_path(verbs, *even_odd, paint, hole),
            Op::Glyphs { font, size, color, run } => self.glyphs_run(*font, *size, *color, run, hole),
            Op::Image { id, src, dst, radius, opacity } => self.image(*id, *src, *dst, *radius, *opacity, hole),
            Op::PushClip { rect, radius } => self.push_clip(*rect, *radius),
            Op::PopClip => match self.top()?.clips.pop() {
                Some(_) => Ok(()),
                None => Err(Fail::new(E_BALANCE, "POP_CLIP without a matching PUSH_CLIP")),
            },
            Op::PushLayer { rect, effects } => {
                self.push_layer(*rect, *effects);
                Ok(())
            }
            // The composite draws into the parent, so its hole is scaled for the parent there.
            Op::PopLayer { projective } => self.pop_layer(*projective, &frame_hole),
            Op::PopMask { invert } => self.pop_mask(*invert),
        }
    }

    fn fill_rrect(&mut self, rect: [f32; 4], radii: [f32; 4], paint: &Paint, hole: &IRect) -> Result<(), Fail> {
        let t = self.transform;
        let inv = match t.invert() {
            Some(i) => i,
            None => return Ok(()),
        };
        let [x, y, w, h] = rect;
        let scale = t.scale();
        let rr = RRect::new(x, y, w, h, radii);
        let px = 1.0 / scale;
        let bbox = t.bounds(x, y, w, h, 1.0);
        let mut shader = PaintShader::new(paint, &inv);
        fill_convex(self.top()?, bbox, &inv, |lx, ly| rrect_cov(&rr, lx, ly, scale, px), &mut shader, hole);
        Ok(())
    }

    fn stroke_rrect(&mut self, rect: [f32; 4], radii: [f32; 4], width: f32, paint: &Paint, hole: &IRect) -> Result<(), Fail> {
        if !(width > 0.0) {
            return Ok(());
        }
        let t = self.transform;
        let inv = match t.invert() {
            Some(i) => i,
            None => return Ok(()),
        };
        let [x, y, w, h] = rect;
        let scale = t.scale();
        let outer = RRect::new(x, y, w, h, radii);
        let inner = outer.inset(width);
        let px = 1.0 / scale;
        let bbox = t.bounds(x, y, w, h, 1.0);
        let solid = paint.solid().map(F4::new);
        let layer = self.top()?;
        let bbox = visible(layer, bbox);
        if bbox.is_empty() || hole.contains(&bbox) {
            return Ok(());
        }
        let clips = &layer.clips;
        let surface = &mut layer.surface;
        for yy in bbox.y0..bbox.y1 {
            let fy = yy as f32 + 0.5;
            let local = |x: i32| inv.apply(x as f32 + 0.5, fy);
            let s = span::scan(bbox.x0, bbox.x1, |x| {
                let (lx, ly) = local(x);
                rrect_cov(&outer, lx, ly, scale, px)
            });
            if s.is_empty() {
                continue;
            }
            // The ring's hole: where the inner rect covers fully, the stroke is empty.
            let ring = match &inner {
                Some(i) => span::scan(s.lo, s.hi, |x| {
                    let (lx, ly) = local(x);
                    rrect_cov(i, lx, ly, scale, px)
                }),
                None => Span { lo: s.lo, hi: s.lo, solid_lo: s.lo, solid_hi: s.lo },
            };
            let c = span::clip_row(clips, fy, s.lo, s.hi);
            let sp = s.intersect(&c);
            if sp.is_empty() {
                continue;
            }
            for (lo, hi) in outside(hole, yy, sp.lo, sp.hi) {
                if lo >= hi {
                    continue;
                }
                let row = surface.row(yy, lo, hi);
                for (i, p) in row.chunks_exact_mut(4).enumerate() {
                    let xx = lo + i as i32;
                    if ring.solid(xx) {
                        continue;
                    }
                    let (lx, ly) = local(xx);
                    let co = if s.solid(xx) { 1.0 } else { rrect_cov(&outer, lx, ly, scale, px) };
                    let ci = match &inner {
                        Some(i) if xx >= ring.lo && xx < ring.hi => rrect_cov(i, lx, ly, scale, px),
                        _ => 0.0,
                    };
                    let mut k = co - ci;
                    if k <= 0.0 {
                        continue;
                    }
                    if !c.solid(xx) {
                        k *= clip::coverage(clips, xx as f32 + 0.5, fy);
                        if k <= 0.0 {
                            continue;
                        }
                    }
                    blend(p, solid.unwrap_or_else(|| F4::new(paint.at(lx, ly))), k);
                }
            }
        }
        Ok(())
    }

    fn shadow_rrect(&mut self, rect: [f32; 4], radius: f32, sigma: f32, color: [f32; 4], hole: &IRect) -> Result<(), Fail> {
        let t = self.transform;
        let inv = match t.invert() {
            Some(i) => i,
            None => return Ok(()),
        };
        if !(sigma > 0.05) {
            return self.fill_rrect(rect, [radius; 4], &Paint::Solid(color), hole);
        }
        let [x, y, w, h] = rect;
        let rr = RRect::new(x, y, w, h, [radius; 4]);
        let corner = rr.r[0].min(rr.hx).min(rr.hy);
        let reach = 3.0 * sigma;
        let bbox = t.bounds(x - reach, y - reach, w + 2.0 * reach, h + 2.0 * reach, 1.0);
        let cache = self.cache.clone();
        let op = self.op_index;
        let layer = self.top()?;
        let full = visible_full(layer, bbox);
        let bbox = visible(layer, bbox);
        if bbox.is_empty() || hole.contains(&bbox) {
            return Ok(());
        }
        let color = F4::new(color);
        if t.b == 0.0 && t.c == 0.0 {
            // The grids and column profiles depend on the whole-frame rect, so bands share them.
            match cache.as_ref().and_then(|c| c.shadows.get(op)) {
                None => {
                    let pre = shadow_pre(full, &t, &inv, &rr, corner, sigma);
                    shadow_axis_aligned(layer, bbox, &AxisShadow { bbox: full, pre: &pre, inv: &inv, rr: &rr, corner, sigma, color }, hole);
                }
                Some(slot) => {
                    let pre = slot.get_or_init(|| shadow_pre(full, &t, &inv, &rr, corner, sigma));
                    shadow_axis_aligned(layer, bbox, &AxisShadow { bbox: full, pre, inv: &inv, rr: &rr, corner, sigma, color }, hole);
                }
            }
            return Ok(());
        }
        let clips = &layer.clips;
        let surface = &mut layer.surface;
        for yy in bbox.y0..bbox.y1 {
            let fy = yy as f32 + 0.5;
            let c = span::clip_row(clips, fy, bbox.x0, bbox.x1);
            if c.is_empty() {
                continue;
            }
            for (lo, hi) in outside(hole, yy, c.lo, c.hi) {
                if lo >= hi {
                    continue;
                }
                let row = surface.row(yy, lo, hi);
                for (i, p) in row.chunks_exact_mut(4).enumerate() {
                    let xx = lo + i as i32;
                    let (lx, ly) = inv.apply(xx as f32 + 0.5, fy);
                    // Deep inside, the blurred box is solid; skip the integral.
                    let v = if rr.sd(lx, ly) < -reach { 1.0 } else { rrect::shadow(lx, ly, rr.cx, rr.cy, rr.hx, rr.hy, corner, sigma, 4) };
                    let mut k = minf(v, 1.0);
                    if k <= 1e-4 {
                        continue;
                    }
                    if !c.solid(xx) {
                        k *= clip::coverage(clips, xx as f32 + 0.5, fy);
                    }
                    blend(p, color, k);
                }
            }
        }
        Ok(())
    }

    fn fill_path(&mut self, verbs: &[Verb], even_odd: bool, paint: &Paint, hole: &IRect) -> Result<(), Fail> {
        let t = self.transform;
        let inv = t.invert().unwrap_or(Affine::IDENTITY);
        let cache = self.cache.clone();
        let op = self.op_index;
        let Renderer { layers, segs, acc, cov, .. } = self;
        let layer = layers.last_mut().ok_or_else(|| Fail::new(E_STATE, "call init before render"))?;
        let mut compute = |layer: &mut Layer, cov: &mut Vec<f32>| -> IRect {
            segs.clear();
            if !path::flatten(verbs, &t, segs) {
                return IRect::EMPTY;
            }
            let rect = visible_full(layer, path::bounds(segs));
            // Marks the layer touched as a whole-frame render does (before the hole test).
            visible(layer, rect);
            if rect.is_empty() || hole.contains(&rect) {
                return IRect::EMPTY;
            }
            if even_odd {
                path::coverage_rule(segs, rect, true, cov);
            } else {
                path::coverage_nonzero(segs, rect, acc, cov);
            }
            rect
        };
        match cache.as_ref().and_then(|c| c.coverage.get(op)) {
            None => {
                let rect = compute(layer, cov);
                if !rect.is_empty() {
                    composite_coverage(layer, rect, cov, paint, &inv, false, hole, (rect.y0, rect.y1));
                }
            }
            Some(slot) => {
                let entries = slot.get_or_init(|| {
                    let mut c = Vec::new();
                    let rect = compute(layer, &mut c);
                    Ok(vec![(rect, c)])
                });
                let entries = entries.as_ref().map_err(|(code, m)| Fail::new(*code, m.clone()))?;
                for (rect, c) in entries {
                    let band = visible(layer, *rect);
                    if !band.is_empty() && !hole.contains(&band) {
                        composite_coverage(layer, *rect, c, paint, &inv, false, hole, (band.y0, band.y1));
                    }
                }
            }
        }
        Ok(())
    }

    fn glyphs_run(&mut self, font: u32, size: f32, color: [f32; 4], run: &[(u32, f32, f32)], hole: &IRect) -> Result<(), Fail> {
        let t = self.transform;
        let cache = self.cache.clone();
        let op = self.op_index;
        let Renderer { layers, segs, acc, cov, glyphs, .. } = self;
        let layer = layers.last_mut().ok_or_else(|| Fail::new(E_STATE, "call init before render"))?;
        let paint = Paint::Solid(color);
        // One glyph's coverage, over the rect a whole-frame render uses; EMPTY when it draws nothing.
        let mut one = |layer: &mut Layer, glyph: u32, x: f32, y: f32, cov: &mut Vec<f32>| -> Result<IRect, Fail> {
            let outline = glyphs.get(&key(font, glyph)).ok_or_else(|| Fail::new(E_MISSING, format!("glyph {glyph} of font {font} was never defined")))?;
            if outline.is_empty() {
                return Ok(IRect::EMPTY);
            }
            // Em units, y up → local: (x + gx·size, y − gy·size), then the current transform.
            let m = Affine { a: size, b: 0.0, c: 0.0, d: -size, e: x, f: y }.then(&t);
            segs.clear();
            if !path::flatten(outline, &m, segs) {
                return Ok(IRect::EMPTY);
            }
            let rect = visible_full(layer, path::bounds(segs));
            visible(layer, rect);
            if rect.is_empty() || hole.contains(&rect) {
                return Ok(IRect::EMPTY);
            }
            path::coverage_nonzero(segs, rect, acc, cov);
            Ok(rect)
        };
        match cache.as_ref().and_then(|c| c.coverage.get(op)) {
            None => {
                for &(glyph, x, y) in run {
                    let rect = one(layer, glyph, x, y, cov)?;
                    if !rect.is_empty() {
                        composite_coverage(layer, rect, cov, &paint, &Affine::IDENTITY, true, hole, (rect.y0, rect.y1));
                    }
                }
            }
            Some(slot) => {
                let entries = slot.get_or_init(|| {
                    let mut out = Vec::with_capacity(run.len());
                    for &(glyph, x, y) in run {
                        let mut c = Vec::new();
                        match one(layer, glyph, x, y, &mut c) {
                            Ok(rect) => out.push((rect, c)),
                            Err(f) => return Err((f.code, f.message)),
                        }
                    }
                    Ok(out)
                });
                let entries = entries.as_ref().map_err(|(code, m)| Fail::new(*code, m.clone()))?;
                for (rect, c) in entries {
                    if rect.is_empty() {
                        continue;
                    }
                    let band = visible(layer, *rect);
                    if !band.is_empty() && !hole.contains(&band) {
                        composite_coverage(layer, *rect, c, &paint, &Affine::IDENTITY, true, hole, (band.y0, band.y1));
                    }
                }
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn image(&mut self, id: u32, src: [f32; 4], dst: [f32; 4], radius: f32, opacity: f32, hole: &IRect) -> Result<(), Fail> {
        let t = self.transform;
        let [sx, sy, sw, sh] = src;
        let [dx, dy, dw, dh] = dst;
        if !(sw > 0.0 && sh > 0.0 && dw > 0.0 && dh > 0.0 && opacity > 0.0) {
            return Ok(());
        }
        let inv = match t.invert() {
            Some(i) => i,
            None => return Ok(()),
        };
        let scale = t.scale();
        let Renderer { layers, images, .. } = self;
        let img = images.get(&id).ok_or_else(|| Fail::new(E_MISSING, format!("image {id} was never loaded")))?;
        let layer = layers.last_mut().ok_or_else(|| Fail::new(E_STATE, "call init before render"))?;
        // The mip level whose pixels are closest to (but not smaller than) a surface pixel.
        let mut minify = (sw / dw).max(sh / dh) / scale;
        let mut level = 0;
        while minify >= 2.0 && level + 1 < img.level_count() {
            minify *= 0.5;
            level += 1;
        }
        let lv = match img.level(level) {
            Some(l) => l,
            None => return Ok(()),
        };
        let kx = lv.w as f32 / img.width().max(1) as f32;
        let ky = lv.h as f32 / img.height().max(1) as f32;
        let lo = (sx * kx, sy * ky);
        let hi = ((sx + sw) * kx, (sy + sh) * ky);
        let (ux, vy) = (sw / dw * kx, sh / dh * ky);
        let rr = RRect::new(dx, dy, dw, dh, [radius; 4]);
        let px = 1.0 / scale;
        let bbox = t.bounds(dx, dy, dw, dh, 1.0);
        let map = ImageMap { level: lv, ux, vy, u0: sx * kx - dx * ux, v0: sy * ky - dy * vy, lo, hi, opacity: opacity.min(1.0) };
        let shape = |lx: f32, ly: f32| rrect_cov(&rr, lx, ly, scale, px);
        let vis = visible(layer, bbox);
        if vis.is_empty() || hole.contains(&vis) {
            return Ok(());
        }
        if inv.b == 0.0 && inv.c == 0.0 {
            let mut shader = ImageAxisShader::new(map, inv, vis.x0, vis.x1);
            fill_convex(layer, vis, &inv, shape, &mut shader, hole);
        } else {
            let mut shader = ImageShader::new(map, inv);
            fill_convex(layer, vis, &inv, shape, &mut shader, hole);
        }
        Ok(())
    }

    fn push_clip(&mut self, rect: [f32; 4], radius: f32) -> Result<(), Fail> {
        let t = self.transform;
        let [x, y, w, h] = rect;
        let clip = match t.invert() {
            Some(inv) => Clip { rrect: RRect::new(x, y, w, h, [radius; 4]), inv, scale: t.scale(), bounds: t.bounds(x, y, w, h, 1.0) },
            // A clip through a degenerate transform hides everything.
            None => Clip { rrect: RRect::new(0.0, 0.0, 0.0, 0.0, [0.0; 4]), inv: Affine::IDENTITY, scale: 1.0, bounds: IRect::EMPTY },
        };
        self.top()?.clips.push(clip);
        Ok(())
    }

    fn push_layer(&mut self, rect: [f32; 4], effects: Effects) {
        const QUARTER_BLUR: f32 = 16.0;
        let [x, y, w, h] = rect;
        // A blurred layer is drawn smaller from the start: the blur hides the difference, and
        // everything inside costs a quarter (half resolution, σ ≥ 1) or a sixteenth (a quarter, for
        // a blur of σ ≥ QUARTER_BLUR of its parent's pixels).
        let shrink = if !(effects.blur >= 1.0 && effects.opacity > 0.0) {
            1.0
        } else if effects.blur * self.scale_of() >= QUARTER_BLUR {
            0.25
        } else {
            0.5
        };
        let s = self.scale_of() * shrink;
        let (fw, fh) = (self.width as f32, self.height as f32);
        // Layers may reach past the frame (a card drawn flat before it is turned), but not
        // without limit.
        let limit = IRect::around(-fw * s, -fh * s, 2.0 * fw * s, 2.0 * fh * s);
        let r = IRect::around(x * s, y * s, (x + w.max(0.0)) * s, (y + h.max(0.0)) * s).intersect(&limit);
        let r = if r.is_empty() { IRect::EMPTY } else { r };
        // A band worker only holds its band's rows of the layer, and all of its columns (a layer
        // may reach past the frame; only unblurred, flat layers reach a band, the rest are drawn
        // whole beforehand).
        let held = match (&self.cache, self.layers.first()) {
            (Some(_), Some(root)) => IRect::new(r.x0, r.y0.max(root.surface.rect.y0), r.x1, r.y1.min(root.surface.rect.y1)),
            _ => r,
        };
        let held = if held.is_empty() { IRect::EMPTY } else { held };
        let buf = self.pool.pop().unwrap_or_default();
        self.layers.push(Layer { surface: Surface::with_buffer(held, buf), full: r, clips: Vec::new(), effects, dirty: IRect::EMPTY, scale: s });
        self.transform = scaled(&self.raw, s);
    }

    fn pop_layer(&mut self, projective: Option<Homography>, frame_hole: &IRect) -> Result<(), Fail> {
        if self.layers.len() < 2 {
            return Err(Fail::new(E_BALANCE, "POP_LAYER without a matching PUSH_LAYER"));
        }
        let layer = match self.layers.pop() {
            Some(l) => l,
            None => return Err(Fail::new(E_BALANCE, "no layer to pop")),
        };
        if !layer.clips.is_empty() {
            return Err(Fail::new(E_BALANCE, "POP_LAYER with clips still pushed inside the layer"));
        }
        let parent_scale = self.scale_of();
        self.transform = scaled(&self.raw, parent_scale);
        let hole = scale_rect_inward(frame_hole, parent_scale);
        let mut t0 = if self.profile.is_some() { now_ms() } else { 0.0 };
        let mut lap = |profile: &mut Option<Profile>, name: &'static str| {
            if let Some(p) = profile {
                let t = now_ms();
                p.step(name, t - t0);
                t0 = t;
            }
        };
        let fin = self.finish_layer(layer, parent_scale);
        lap(&mut self.profile, "layer blur");
        let parent = self.layers.last_mut().ok_or_else(|| Fail::new(E_STATE, "no parent layer"))?;
        composite_finished(parent, &fin, projective, &hole, parent_scale);
        lap(&mut self.profile, "layer composite");
        self.recycle(fin);
        lap(&mut self.profile, "layer zero");
        Ok(())
    }

    /// Multiplies the parent layer by this layer's alpha. Everything the parent drew is visited,
    /// because outside the mask's own pixels its alpha is zero.
    fn pop_mask(&mut self, invert: bool) -> Result<(), Fail> {
        if self.layers.len() < 3 {
            return Err(Fail::new(E_BALANCE, "POP_MASK needs a mask layer and a layer to mask"));
        }
        let mask = match self.layers.pop() {
            Some(l) => l,
            None => return Err(Fail::new(E_BALANCE, "no layer to pop")),
        };
        if !mask.clips.is_empty() {
            return Err(Fail::new(E_BALANCE, "POP_MASK with clips still pushed inside the layer"));
        }
        if mask.effects.blur > 0.0 {
            return Err(Fail::new(E_VALUE, "a mask layer has no blur of its own: blur what is inside it"));
        }
        let scale = self.scale_of();
        self.transform = scaled(&self.raw, scale);
        let parent = self.layers.last_mut().ok_or_else(|| Fail::new(E_STATE, "no parent layer"))?;
        let region = parent.dirty.intersect(&parent.surface.rect);
        if !region.is_empty() {
            let src = &mask.surface;
            for y in region.y0..region.y1 {
                let row = parent.surface.row(y, region.x0, region.x1);
                for (i, p) in row.chunks_exact_mut(4).enumerate() {
                    let a = src.get(region.x0 + i as i32, y)[3];
                    let k = if invert { 1.0 - a } else { a };
                    for v in p.iter_mut() {
                        *v *= k;
                    }
                }
            }
        }
        let fin = Finished { touched: mask.dirty, ratio: 1.0, opacity: 1.0, layer: mask };
        self.recycle(fin);
        Ok(())
    }

    /// The first half of popping a layer: work out what it touched and blur it.
    fn finish_layer(&mut self, mut layer: Layer, parent_scale: f32) -> Finished {
        let fx = layer.effects;
        // Blur sigma in this layer's pixels. A smaller layer already carries some blur (its
        // anti-aliasing is a box a layer pixel wide, variance 1/12, and the bilinear upsampling adds
        // 1/24, both in layer pixels: 1/3 and 1/6 of a parent pixel at half resolution), so only
        // the rest is applied.
        let ratio = layer.scale / parent_scale;
        let sigma = if ratio < 1.0 { ((fx.blur * parent_scale).powi(2) - 0.125 / (ratio * ratio)).max(0.0).sqrt() * ratio } else { fx.blur * layer.scale };
        let touched = layer.dirty.grow(layer::reach(sigma)).intersect(&layer.surface.rect);
        let opacity = clampf(fx.opacity, 0.0, 1.0);
        if !touched.is_empty() && opacity > 0.0 {
            layer::blur(&mut layer.surface, touched, sigma, &mut self.blur_a, &mut self.blur_b, &mut self.blur_sum);
        }
        Finished { layer, touched, ratio, opacity }
    }

    /// Hands a finished layer's buffer back zeroed (only what was touched needs it).
    fn recycle(&mut self, fin: Finished) {
        let mut layer = fin.layer;
        layer.surface.zero(fin.touched);
        if self.pool.len() < POOL {
            self.pool.push(layer.surface.px);
        }
    }

    /// The PNG made by the last `png` call.
    pub fn last_png(&self) -> &[u8] {
        &self.png
    }

    fn root(&self) -> Option<&Surface> {
        self.layers.first().map(|l| &l.surface)
    }

    pub fn rgba8(&mut self) -> Option<&[u8]> {
        if !self.rgba_fresh {
            let Renderer { layers, rgba, .. } = self;
            output::rgba8(&layers.first()?.surface, rgba);
            self.rgba_fresh = true;
        }
        Some(&self.rgba)
    }

    pub fn yuv420(&mut self) -> Result<&[u8], Fail> {
        let Renderer { layers, yuv, .. } = self;
        let root = layers.first().ok_or_else(|| Fail::new(E_STATE, "call init before yuv420"))?;
        if !output::yuv420(&root.surface, yuv) {
            return Err(Fail::new(E_VALUE, "yuv420 needs an even width and height"));
        }
        Ok(&self.yuv)
    }

    /// `rgba8` straight into a caller's buffer (width·height·4 bytes).
    pub fn rgba8_into(&mut self, dst: &mut [u8]) -> Result<(), Fail> {
        let root = self.layers.first().ok_or_else(|| Fail::new(E_STATE, "call init before rgba8"))?;
        if !output::rgba8_into(&root.surface, dst) {
            return Err(Fail::new(E_VALUE, format!("rgba8 needs a buffer of {} bytes, got {}", root.surface.px.len(), dst.len())));
        }
        Ok(())
    }

    /// `yuv420` straight into a caller's buffer (width·height·3/2 bytes).
    pub fn yuv420_into(&mut self, dst: &mut [u8]) -> Result<(), Fail> {
        let root = self.layers.first().ok_or_else(|| Fail::new(E_STATE, "call init before yuv420"))?;
        if !output::yuv420_into(&root.surface, dst) {
            return Err(Fail::new(E_VALUE, format!("yuv420 needs an even frame and a buffer of {} bytes, got {}", (self.width * self.height * 3 / 2), dst.len())));
        }
        Ok(())
    }

    /// Intra-frame threads for `render_yuv420` (1 = render on the calling thread).
    pub fn set_threads(&mut self, threads: usize) {
        self.threads = threads.max(1);
    }

    pub fn png(&mut self) -> Result<&[u8], Fail> {
        let (w, h) = match self.root() {
            Some(r) => (r.rect.width(), r.rect.height()),
            None => return Err(Fail::new(E_STATE, "call init before png")),
        };
        if self.rgba8().is_none() {
            return Err(Fail::new(E_STATE, "call init before png"));
        }
        self.png = output::png(&self.rgba, w, h);
        Ok(&self.png)
    }
}

/// The common case, a shadow under an unrotated card: a blurred rect is exactly
/// `axis(x)·axis(y)`, one erf pair per column and per row. Only the corner zones, where the
/// rounding matters, need the full integral, which is smooth enough to evaluate on a grid a
/// quarter sigma apart and interpolate.
/// Rounding moves at most a few percent of the blur, so 2σ past the corner is where it fades
/// out. A square corner needs no zones at all.
fn corner_zones(rr: &RRect, corner: f32, sigma: f32) -> (f32, f32) {
    if corner > 0.0 {
        (rr.hx - corner - 2.0 * sigma, rr.hy - corner - 2.0 * sigma)
    } else {
        (f32::INFINITY, f32::INFINITY)
    }
}

/// The band-independent part of an axis-aligned shadow over `bbox` (its whole-frame rect):
/// the corner grids and the per-column profile.
fn shadow_pre(bbox: IRect, t: &Affine, inv: &Affine, rr: &RRect, corner: f32, sigma: f32) -> ShadowPre {
    let reach = 3.0 * sigma;
    let (zx, zy) = corner_zones(rr, corner, sigma);
    let full = |fx: f32, fy: f32| {
        let (lx, ly) = inv.apply(fx, fy);
        rrect::shadow(lx, ly, rr.cx, rr.cy, rr.hx, rr.hy, corner, sigma, 8)
    };
    let step = (sigma * t.a.abs().min(t.d.abs()) * 0.25) as i32;
    let grids: Vec<Grid> = if step >= 2 && corner > 0.0 {
        let xs = [(rr.cx - rr.hx - reach, rr.cx - zx), (rr.cx + zx, rr.cx + rr.hx + reach)];
        let ys = [(rr.cy - rr.hy - reach, rr.cy - zy), (rr.cy + zy, rr.cy + rr.hy + reach)];
        let mut out = Vec::with_capacity(4);
        for (y0, y1) in ys {
            for (x0, x1) in xs {
                let zone = t.bounds(x0, y0, (x1 - x0).max(0.0), (y1 - y0).max(0.0), 1.0).intersect(&bbox);
                out.push(Grid::new(zone, step, &full));
            }
        }
        out
    } else {
        Vec::new()
    };
    let cols: Vec<(f32, f32)> = (bbox.x0..bbox.x1)
        .map(|x| {
            let lx = inv.a * (x as f32 + 0.5) + inv.e;
            (lx, rrect::axis(lx - rr.cx, rr.hx, sigma))
        })
        .collect();
    ShadowPre { grids, cols }
}

/// An axis-aligned shadow: its whole-frame rect, what `shadow_pre` worked out for it, and how it
/// is drawn.
struct AxisShadow<'a> {
    bbox: IRect,
    pre: &'a ShadowPre,
    inv: &'a Affine,
    rr: &'a RRect,
    corner: f32,
    sigma: f32,
    color: F4,
}

/// Draws an axis-aligned shadow on the rows of `rows` (the part this surface holds).
fn shadow_axis_aligned(layer: &mut Layer, rows: IRect, shadow: &AxisShadow, hole: &IRect) {
    let AxisShadow { bbox, pre, inv, rr, corner, sigma, color } = *shadow;
    let (zx, zy) = corner_zones(rr, corner, sigma);
    let full = |fx: f32, fy: f32| {
        let (lx, ly) = inv.apply(fx, fy);
        rrect::shadow(lx, ly, rr.cx, rr.cy, rr.hx, rr.hy, corner, sigma, 8)
    };
    let (grids, cols) = (&pre.grids, &pre.cols);
    let clips = &layer.clips;
    let surface = &mut layer.surface;
    for y in rows.y0..rows.y1 {
        let fy = y as f32 + 0.5;
        let ly = inv.d * fy + inv.f;
        let gy = rrect::axis(ly - rr.cy, rr.hy, sigma);
        let in_band = (ly - rr.cy).abs() >= zy;
        let c = span::clip_row(clips, fy, bbox.x0, bbox.x1);
        if c.is_empty() {
            continue;
        }
        for (lo, hi) in outside(hole, y, c.lo, c.hi) {
            if lo >= hi {
                continue;
            }
            let row = surface.row(y, lo, hi);
            let skip = (lo - bbox.x0) as usize;
            for ((i, p), &(lx, gx)) in row.chunks_exact_mut(4).enumerate().zip(&cols[skip..]) {
                let x = lo + i as i32;
                let v = if in_band && (lx - rr.cx).abs() >= zx {
                    let q = (lx >= rr.cx) as usize + 2 * (ly >= rr.cy) as usize;
                    match grids.get(q).and_then(|g| g.at(x, y)) {
                        Some(v) => v,
                        None => full(x as f32 + 0.5, fy),
                    }
                } else {
                    gx * gy
                };
                if v <= 1e-4 {
                    continue;
                }
                let mut k = minf(v, 1.0);
                if !c.solid(x) {
                    k *= clip::coverage(clips, x as f32 + 0.5, fy);
                    if k <= 0.0 {
                        continue;
                    }
                }
                blend(p, color, k);
            }
        }
    }
}

/// A texel-space coordinate in 16.16 fixed point (saturating; positions are far inside ±32768).
#[inline(always)]
fn fixed(v: f32) -> i32 {
    (v * 65536.0) as i32
}

/// What a layer composites from: its own pixels, or a half-resolution blurred copy.
struct Source<'a> {
    surface: &'a Surface,
    /// Source pixels per layer pixel (1 or 0.5).
    scale: f32,
}

/// The second half of popping a layer: composite it into its parent.
fn composite_finished(parent: &mut Layer, fin: &Finished, projective: Option<Homography>, hole: &IRect, parent_scale: f32) {
    let (touched, ratio) = (fin.touched, fin.ratio);
    if touched.is_empty() || !(fin.opacity > 0.0) {
        return;
    }
    let fx = fin.layer.effects;
    match projective {
        None => {
            let source = Source { surface: &fin.layer.surface, scale: ratio };
            // The touched rect in the parent's pixels.
            let region = if ratio == 1.0 { touched } else { IRect::around(touched.x0 as f32 / ratio, touched.y0 as f32 / ratio, touched.x1 as f32 / ratio, touched.y1 as f32 / ratio) };
            composite_in_place(parent, &source, region, &fx, fin.opacity, hole);
        }
        Some(h) => {
            // The map from this layer's pixels to the parent's: undo this layer's scale,
            // apply the list's map (frame pixels to frame pixels), apply the parent's.
            let into = [parent_scale, 0.0, 0.0, 0.0, parent_scale, 0.0, 0.0, 0.0, 1.0];
            let out_of = [1.0 / fin.layer.scale, 0.0, 0.0, 0.0, 1.0 / fin.layer.scale, 0.0, 0.0, 0.0, 1.0];
            let m = Homography { m: mul3(&mul3(&into, &h.m), &out_of) };
            composite_projective(parent, &Source { surface: &fin.layer.surface, scale: 1.0 }, touched, &m, &fx, fin.opacity, hole);
        }
    }
}

/// A smaller layer read back at its parent's resolution, a row at a time: each source row is
/// interpolated across once, at every parent column, and each parent row is then interpolated
/// down between two of those. At every pixel that is `Source::sample`'s arithmetic in the same
/// order (the same bits), but a source row's work is shared by every parent row that reads it
/// (four, for a half-resolution layer).
struct Upsampler<'a> {
    src: &'a Surface,
    scale: f32,
    x0: i32,
    /// Each parent column's left texel and its right neighbour's weight.
    cols: Vec<(i32, f32)>,
    /// Two source rows interpolated across, and which rows they are.
    rows: [(i32, Vec<f32>); 2],
}

impl<'a> Upsampler<'a> {
    /// For parent columns `x0..x1`.
    fn new(src: &'a Surface, scale: f32, x0: i32, x1: i32) -> Upsampler<'a> {
        let cols: Vec<(i32, f32)> = (x0..x1)
            .map(|x| {
                let fx = (x as f32 + 0.5) * scale - 0.5;
                let ix = crate::image::floor(fx);
                (ix, fx - ix as f32)
            })
            .collect();
        let n = cols.len() * 4;
        Upsampler { src, scale, x0, cols, rows: [(i32::MIN, vec![0.0; n]), (i32::MIN, vec![0.0; n])] }
    }

    /// Source row `j` interpolated across into `out` (transparent outside the source).
    fn across(src: &Surface, cols: &[(i32, f32)], j: i32, out: &mut [f32]) {
        let row = src.row_ref(j, src.rect.x0, src.rect.x1);
        let texel = |x: i32| if x >= src.rect.x0 && x < src.rect.x1 { F4::load(row.get(((x - src.rect.x0) as usize) * 4..).unwrap_or(&[])) } else { F4::splat(0.0) };
        for (o, &(ix, tx)) in out.chunks_exact_mut(4).zip(cols) {
            texel(ix).lerp(texel(ix + 1), tx).store(o);
        }
    }

    /// Parent row `y`: the rows above and below it, interpolated across, and the weight of the one
    /// below.
    fn row(&mut self, y: i32) -> (&[f32], &[f32], f32) {
        let fy = (y as f32 + 0.5) * self.scale - 0.5;
        let iy = crate::image::floor(fy);
        let ty = fy - iy as f32;
        // Keep a row already worked out: moving down, the lower one becomes the upper.
        if self.rows[0].0 != iy {
            if self.rows[1].0 == iy {
                self.rows.swap(0, 1);
            } else {
                Upsampler::across(self.src, &self.cols, iy, &mut self.rows[0].1);
                self.rows[0].0 = iy;
            }
        }
        if self.rows[1].0 != iy + 1 {
            Upsampler::across(self.src, &self.cols, iy + 1, &mut self.rows[1].1);
            self.rows[1].0 = iy + 1;
        }
        (&self.rows[0].1, &self.rows[1].1, ty)
    }
}

fn composite_in_place(parent: &mut Layer, source: &Source, region: IRect, fx: &Effects, opacity: f32, hole: &IRect) {
    let src = source.surface;
    let direct = source.scale == 1.0;
    let bbox = visible(parent, if direct { region.intersect(&src.rect) } else { region });
    if bbox.is_empty() || hole.contains(&bbox) {
        return;
    }
    let filtered = fx.filtered();
    let bright = F4::new([fx.brightness, fx.brightness, fx.brightness, 1.0]);
    let clips = &parent.clips;
    let dst = &mut parent.surface;
    let mut up = if direct { None } else { Some(Upsampler::new(src, source.scale, bbox.x0, bbox.x1)) };
    for y in bbox.y0..bbox.y1 {
        let fy = y as f32 + 0.5;
        let c = span::clip_row(clips, fy, bbox.x0, bbox.x1);
        if c.is_empty() {
            continue;
        }
        let scaled = up.as_mut().map(|u| (u.x0, u.row(y)));
        for (lo, hi) in outside(hole, y, c.lo, c.hi) {
            if lo >= hi {
                continue;
            }
            let from = if direct { src.row_ref(y, lo, hi) } else { &[] };
            let to = dst.row(y, lo, hi);
            for (i, p) in to.chunks_exact_mut(4).enumerate() {
                let mut s = match scaled {
                    None => F4::load(from.get(i * 4..).unwrap_or(&[])),
                    Some((x0, (above, below, ty))) => {
                        let k = ((lo - x0) as usize + i) * 4;
                        F4::load(above.get(k..).unwrap_or(&[])).lerp(F4::load(below.get(k..).unwrap_or(&[])), ty)
                    }
                };
                if s.is_clear() {
                    continue;
                }
                if filtered {
                    s = filter(s, bright, fx);
                }
                let x = lo + i as i32;
                let mut k = opacity;
                if !c.solid(x) {
                    k *= clip::coverage(clips, x as f32 + 0.5, fy);
                    if k <= 0.0 {
                        continue;
                    }
                }
                if fx.blend == Blend::Normal {
                    blend(p, s, k);
                } else {
                    fx.blend.composite(p, s.lanes(), k);
                }
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn composite_projective(parent: &mut Layer, source: &Source, region: IRect, h: &Homography, fx: &Effects, opacity: f32, hole: &IRect) {
    let inv = match h.invert() {
        Some(i) => i,
        None => return,
    };
    let r = region.grow(1);
    let corners = [(r.x0 as f32, r.y0 as f32), (r.x1 as f32, r.y0 as f32), (r.x0 as f32, r.y1 as f32), (r.x1 as f32, r.y1 as f32)];
    let mut lo = (f32::INFINITY, f32::INFINITY);
    let mut hi = (f32::NEG_INFINITY, f32::NEG_INFINITY);
    for (x, y) in corners {
        match h.apply(x, y) {
            Some((px, py)) => {
                lo = (lo.0.min(px), lo.1.min(py));
                hi = (hi.0.max(px), hi.1.max(py));
            }
            // Part of the layer is behind the viewer; nothing sensible to draw.
            None => return,
        }
    }
    let bbox = visible(parent, IRect::around(lo.0 - 1.0, lo.1 - 1.0, hi.0 + 1.0, hi.1 + 1.0));
    if bbox.is_empty() || hole.contains(&bbox) {
        return;
    }
    let filtered = fx.filtered();
    let bright = F4::new([fx.brightness, fx.brightness, fx.brightness, 1.0]);
    // The touched region in the source's texel space, fixed point, for the walker's bounds test.
    let scale = source.scale;
    let (ux0, vy0, ux1, vy1) = (fixed(r.x0 as f32 * scale - 0.5), fixed(r.y0 as f32 * scale - 0.5), fixed(r.x1 as f32 * scale - 0.5), fixed(r.y1 as f32 * scale - 0.5));
    let m = inv.m;
    let clips = &parent.clips;
    let dst = &mut parent.surface;
    for y in bbox.y0..bbox.y1 {
        let fy = y as f32 + 0.5;
        let c = span::clip_row(clips, fy, bbox.x0, bbox.x1);
        if c.is_empty() {
            continue;
        }
        // The row's share of the projective map, so each pixel adds only its x terms.
        let (bx, by, bw) = (m[1] * fy + m[2], m[4] * fy + m[5], m[7] * fy + m[8]);
        for (lo, hi) in outside(hole, y, c.lo, c.hi) {
            if lo >= hi {
                continue;
            }
            let row = dst.row(y, lo, hi);
            // Exact perspective every 8 pixels and a linear walk in between: over 8 pixels the
            // curvature of these mild turns is far below a hundredth of a pixel. The walk is in
            // 16.16 fixed point over the source's texels, so each pixel is two integer adds.
            let exact = |px: f32| -> Option<(i32, i32)> {
                let w = m[6] * px + bw;
                if !(w > 1e-6) {
                    return None;
                }
                let iw = 1.0 / w;
                let (qx, qy) = ((m[0] * px + bx) * iw, (m[3] * px + by) * iw);
                Some((fixed(qx * scale - 0.5), fixed(qy * scale - 0.5)))
            };
            for (n, chunk) in row.chunks_mut(32).enumerate() {
                let x0 = lo + n as i32 * 8;
                let (a, b) = match (exact(x0 as f32 + 0.5), exact((x0 + 8) as f32 + 0.5)) {
                    (Some(a), Some(b)) => (a, b),
                    _ => continue,
                };
                let (du, dv) = ((b.0 - a.0) >> 3, (b.1 - a.1) >> 3);
                let (mut u, mut v) = a;
                for (i, p) in chunk.chunks_exact_mut(4).enumerate() {
                    let x = x0 + i as i32;
                    let (cu, cv) = (u, v);
                    u += du;
                    v += dv;
                    // Outside what the layer touched there is nothing to sample.
                    if cu < ux0 || cu > ux1 || cv < vy0 || cv > vy1 {
                        continue;
                    }
                    let mut s = source.surface.sample_fixed(cu, cv);
                    if s.is_clear() {
                        continue;
                    }
                    if filtered {
                        s = filter(s, bright, fx);
                    }
                    let mut k = opacity;
                    if !c.solid(x) {
                        k *= clip::coverage(clips, x as f32 + 0.5, fy);
                        if k <= 0.0 {
                            continue;
                        }
                    }
                    if fx.blend == Blend::Normal {
                        blend(p, s, k);
                    } else {
                        fx.blend.composite(p, s.lanes(), k);
                    }
                }
            }
        }
    }
}
