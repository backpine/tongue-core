//! Shaders: where a fill's color comes from, evaluated row by row so per-row and per-column
//! work is done once instead of per pixel.

use crate::geom::Affine;
use crate::image::{floor, Level};
use crate::paint::{ramp, Paint};
use crate::math::{maxf, minf};
use crate::simd::F4;

pub trait Shader {
    /// The color when it is the same everywhere.
    fn solid(&self) -> Option<F4>;
    /// Called once before the pixels of row `y` (center `fy`).
    fn row(&mut self, y: i32, fy: f32);
    /// The premultiplied color at pixel `x` (center `fx`) of the current row.
    fn color(&self, x: i32, fx: f32) -> F4;
    /// Source-over of the colors of pixels `x0..` onto `row` (4 floats each) at full coverage.
    /// Shaders that can compute several pixels at once override it; the result must be what
    /// `color` and `blend` give pixel by pixel.
    #[inline(always)]
    fn blend_row(&self, x0: i32, row: &mut [f32]) {
        for (i, p) in row.chunks_exact_mut(4).enumerate() {
            let x = x0 + i as i32;
            crate::simd::blend(p, self.color(x, x as f32 + 0.5), 1.0);
        }
    }
}

const LUT: usize = 1024;

/// A paint seen through a transform. Gradient position is affine in surface coordinates, so it
/// is `a·fx + base(row)`; the stop ramp is sampled once into a table.
pub struct PaintShader {
    kind: Kind,
    /// LUT entries, 4 floats each.
    lut: Vec<f32>,
    u0: f32,
    v0: f32,
}

enum Kind {
    Solid([f32; 4]),
    Linear { ta: f32, tb: f32, tc: f32 },
    Radial { ua: f32, ub: f32, uc: f32, va: f32, vb: f32, vc: f32 },
    /// Noise isn't affine in surface coordinates: each pixel maps back to local space on its own.
    Noise { inv: Affine, paint: Paint },
}

impl PaintShader {
    /// `inv` maps surface pixels to the paint's local space.
    pub fn new(paint: &Paint, inv: &Affine) -> PaintShader {
        let i = inv;
        let (kind, stops) = match paint {
            Paint::Solid(c) => (Kind::Solid(*c), None),
            Paint::Noise { .. } => (Kind::Noise { inv: *inv, paint: paint.clone() }, None),
            Paint::Linear { x0, y0, dx, dy, inv_len2, stops } => {
                let k = *inv_len2;
                (
                    Kind::Linear { ta: (i.a * dx + i.b * dy) * k, tb: (i.c * dx + i.d * dy) * k, tc: ((i.e - x0) * dx + (i.f - y0) * dy) * k },
                    Some(stops),
                )
            }
            Paint::Radial { cx, cy, irx, iry, stops } => (
                Kind::Radial { ua: i.a * irx, ub: i.c * irx, uc: (i.e - cx) * irx, va: i.b * iry, vb: i.d * iry, vc: (i.f - cy) * iry },
                Some(stops),
            ),
        };
        let lut = match stops {
            Some(stops) => (0..LUT).flat_map(|n| ramp(stops, n as f32 / (LUT - 1) as f32)).collect(),
            None => Vec::new(),
        };
        PaintShader { kind, lut, u0: 0.0, v0: 0.0 }
    }

    #[inline(always)]
    fn lookup(&self, t: f32) -> F4 {
        let t = if t > 0.0 { t.min(1.0) } else { 0.0 };
        let i = (t * (LUT - 1) as f32 + 0.5) as usize * 4;
        F4::load(self.lut.get(i..i + 4).unwrap_or(&[]))
    }
}

impl Shader for PaintShader {
    fn solid(&self) -> Option<F4> {
        match self.kind {
            Kind::Solid(c) => Some(F4::new(c)),
            _ => None,
        }
    }

    #[inline(always)]
    fn row(&mut self, _y: i32, fy: f32) {
        match self.kind {
            Kind::Solid(_) => {}
            Kind::Noise { .. } => self.v0 = fy,
            Kind::Linear { tb, tc, .. } => self.u0 = tb * fy + tc,
            Kind::Radial { ub, uc, vb, vc, .. } => {
                self.u0 = ub * fy + uc;
                self.v0 = vb * fy + vc;
            }
        }
    }

    #[inline(always)]
    fn color(&self, _x: i32, fx: f32) -> F4 {
        match self.kind {
            Kind::Solid(c) => F4::new(c),
            Kind::Noise { ref inv, ref paint } => {
                let (lx, ly) = inv.apply(fx, self.v0);
                F4::new(paint.at(lx, ly))
            }
            Kind::Linear { ta, .. } => self.lookup(ta * fx + self.u0),
            Kind::Radial { ua, va, .. } => {
                let u = ua * fx + self.u0;
                let v = va * fx + self.v0;
                self.lookup((u * u + v * v).sqrt())
            }
        }
    }

    /// Gradients four pixels at a time: positions, the radial distance and the table index in
    /// SSE lanes, with the same operations in the same order as `color` and `lookup`.
    #[cfg(target_arch = "x86_64")]
    #[inline(always)]
    fn blend_row(&self, x0: i32, row: &mut [f32]) {
        use core::arch::x86_64::*;
        let n = row.len() / 4;
        let quads = n / 4;
        if matches!(self.kind, Kind::Solid(_) | Kind::Noise { .. }) || quads == 0 {
            for (i, p) in row.chunks_exact_mut(4).enumerate() {
                let x = x0 + i as i32;
                crate::simd::blend(p, self.color(x, x as f32 + 0.5), 1.0);
            }
            return;
        }
        for q in 0..quads {
            let x = x0 + (q * 4) as i32;
            // SAFETY: SSE2 only (always present on x86_64).
            let idx: [i32; 4] = unsafe {
                let fx = _mm_add_ps(_mm_cvtepi32_ps(_mm_setr_epi32(x, x + 1, x + 2, x + 3)), _mm_set1_ps(0.5));
                let t = match self.kind {
                    Kind::Linear { ta, .. } => _mm_add_ps(_mm_mul_ps(_mm_set1_ps(ta), fx), _mm_set1_ps(self.u0)),
                    Kind::Radial { ua, va, .. } => {
                        let u = _mm_add_ps(_mm_mul_ps(_mm_set1_ps(ua), fx), _mm_set1_ps(self.u0));
                        let v = _mm_add_ps(_mm_mul_ps(_mm_set1_ps(va), fx), _mm_set1_ps(self.v0));
                        _mm_sqrt_ps(_mm_add_ps(_mm_mul_ps(u, u), _mm_mul_ps(v, v)))
                    }
                    Kind::Solid(_) | Kind::Noise { .. } => _mm_setzero_ps(),
                };
                // `if t > 0 { t.min(1) } else { 0 }`: max(t, 0) takes 0 for NaN too, as the branch does.
                let t = _mm_min_ps(_mm_max_ps(t, _mm_setzero_ps()), _mm_set1_ps(1.0));
                let i = _mm_cvttps_epi32(_mm_add_ps(_mm_mul_ps(t, _mm_set1_ps((LUT - 1) as f32)), _mm_set1_ps(0.5)));
                let mut out = [0i32; 4];
                _mm_storeu_si128(out.as_mut_ptr().cast::<__m128i>(), i);
                out
            };
            for (k, &i) in idx.iter().enumerate() {
                let at = (q * 4 + k) * 4;
                let i = i as usize * 4;
                if let Some(p) = row.get_mut(at..at + 4) {
                    crate::simd::blend(p, F4::load(self.lut.get(i..i + 4).unwrap_or(&[])), 1.0);
                }
            }
        }
        for i in quads * 4..n {
            let x = x0 + i as i32;
            if let Some(p) = row.get_mut(i * 4..i * 4 + 4) {
                crate::simd::blend(p, self.color(x, x as f32 + 0.5), 1.0);
            }
        }
    }
}

/// Where an image's pixels come from: the source rect of one mip level mapped onto the
/// destination rect.
pub struct ImageMap<'a> {
    pub level: &'a Level,
    /// Level pixels per local unit, and the level position of local (0, 0).
    pub ux: f32,
    pub vy: f32,
    pub u0: f32,
    pub v0: f32,
    /// The source rect in level pixels; sampling stays inside it.
    pub lo: (f32, f32),
    pub hi: (f32, f32),
    pub opacity: f32,
}

/// Keeps a sample position inside the source rect (by half a texel), so a cropped source never
/// bleeds in its neighbours.
#[inline(always)]
fn keep(t: f32, lo: f32, hi: f32) -> f32 {
    if hi - lo > 1.0 {
        minf(maxf(t, lo + 0.5), hi - 0.5)
    } else {
        0.5 * (lo + hi)
    }
}

#[inline(always)]
fn fade(c: [f32; 4], k: f32) -> F4 {
    if k >= 1.0 {
        F4::new(c)
    } else {
        F4::new(c).scale(k)
    }
}

/// Any transform: each pixel is mapped to the image through the inverse transform.
pub struct ImageShader<'a> {
    pub map: ImageMap<'a>,
    pub inv: Affine,
    fy: f32,
}

impl<'a> ImageShader<'a> {
    pub fn new(map: ImageMap<'a>, inv: Affine) -> ImageShader<'a> {
        ImageShader { map, inv, fy: 0.0 }
    }
}

impl Shader for ImageShader<'_> {
    fn solid(&self) -> Option<F4> {
        None
    }

    fn row(&mut self, _y: i32, fy: f32) {
        self.fy = fy;
    }

    #[inline(always)]
    fn color(&self, _x: i32, fx: f32) -> F4 {
        let m = &self.map;
        let (lx, ly) = self.inv.apply(fx, self.fy);
        fade(m.level.sample(m.u0 + lx * m.ux, m.v0 + ly * m.vy, m.lo, m.hi), m.opacity)
    }
}

/// Unrotated transforms: the texel column and weight depend only on x, the row only on y, so
/// both are computed once and each pixel is four loads and a lerp.
pub struct ImageAxisShader<'a> {
    map: ImageMap<'a>,
    x0: i32,
    /// Per column: left texel byte offset, right texel byte offset, weight of the right one.
    cols: Vec<(usize, usize, f32)>,
    rows: (usize, usize, f32),
    inv: Affine,
}

impl<'a> ImageAxisShader<'a> {
    /// For surface columns `x0..x1`; `inv` must have no rotation (b = c = 0).
    pub fn new(map: ImageMap<'a>, inv: Affine, x0: i32, x1: i32) -> ImageAxisShader<'a> {
        let w = map.level.w;
        let cols = (x0..x1)
            .map(|x| {
                let lx = inv.a * (x as f32 + 0.5) + inv.e;
                let fx = keep(map.u0 + lx * map.ux, map.lo.0, map.hi.0) - 0.5;
                let ix = floor(fx).max(0);
                let t = fx - ix as f32;
                let i0 = (ix as usize).min(w.saturating_sub(1));
                let i1 = (i0 + 1).min(w.saturating_sub(1));
                (i0 * 4, i1 * 4, t)
            })
            .collect();
        ImageAxisShader { map, x0, cols, rows: (0, 0, 0.0), inv }
    }
}

impl Shader for ImageAxisShader<'_> {
    fn solid(&self) -> Option<F4> {
        None
    }

    #[inline(always)]
    fn row(&mut self, _y: i32, fy: f32) {
        let m = &self.map;
        let ly = self.inv.d * fy + self.inv.f;
        let fv = keep(m.v0 + ly * m.vy, m.lo.1, m.hi.1) - 0.5;
        let iy = floor(fv).max(0);
        let h = m.level.h;
        let r0 = (iy as usize).min(h.saturating_sub(1));
        let r1 = (r0 + 1).min(h.saturating_sub(1));
        self.rows = (r0 * m.level.w * 4, r1 * m.level.w * 4, fv - iy as f32);
    }

    #[inline(always)]
    fn color(&self, x: i32, _fx: f32) -> F4 {
        let (i0, i1, tx) = match self.cols.get((x - self.x0) as usize) {
            Some(c) => *c,
            None => return F4::splat(0.0),
        };
        let (r0, r1, ty) = self.rows;
        let d = &self.map.level.data;
        let (a, b, c, e) = match (d.get(r0 + i0..r0 + i0 + 4), d.get(r0 + i1..r0 + i1 + 4), d.get(r1 + i0..r1 + i0 + 4), d.get(r1 + i1..r1 + i1 + 4)) {
            (Some(a), Some(b), Some(c), Some(e)) => (a, b, c, e),
            _ => return F4::splat(0.0),
        };
        let top = F4::from_rgba8(a).lerp(F4::from_rgba8(b), tx);
        let bot = F4::from_rgba8(c).lerp(F4::from_rgba8(e), tx);
        top.lerp(bot, ty).scale(self.map.opacity * (1.0 / 255.0))
    }
}
