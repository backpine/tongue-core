//! Layer effects applied when a layer is composited: blur and the color filter. Both work on
//! the part of the layer that was actually drawn (plus the blur's reach), not the whole layer.

use crate::geom::IRect;
use crate::simd::F4;
use crate::surface::Surface;

#[derive(Clone, Copy, Debug)]
pub struct Effects {
    pub opacity: f32,
    pub brightness: f32,
    pub saturate: f32,
    pub blur: f32,
    pub contrast: f32,
    /// The cosine and sine of a hue rotation (1 and 0: none). Worked out by the engine: the raster
    /// has no trigonometry, so these can't differ between hosts.
    pub hue_cos: f32,
    pub hue_sin: f32,
    pub blend: Blend,
}

impl Effects {
    /// Whether compositing has to run the color filter.
    pub fn filtered(&self) -> bool {
        self.brightness != 1.0 || self.saturate != 1.0 || self.contrast != 1.0 || self.hue_cos != 1.0 || self.hue_sin != 0.0
    }
}

/// How a layer's pixels combine with its parent's.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Blend {
    Normal,
    Multiply,
    Screen,
    Overlay,
    SoftLight,
    ColorDodge,
    /// Adds source to destination (averaging samples with a weight as opacity).
    Plus,
}

impl Blend {
    pub fn from_u32(v: u32) -> Option<Blend> {
        Some(match v {
            0 => Blend::Normal,
            1 => Blend::Multiply,
            2 => Blend::Screen,
            3 => Blend::Overlay,
            4 => Blend::SoftLight,
            5 => Blend::ColorDodge,
            6 => Blend::Plus,
            _ => return None,
        })
    }

    /// The mode's function of one straight-alpha channel (backdrop, source), as in CSS compositing.
    #[inline(always)]
    fn channel(self, cb: f32, cs: f32) -> f32 {
        let multiply = |a: f32, b: f32| a * b;
        let screen = |a: f32, b: f32| a + b - a * b;
        match self {
            Blend::Normal | Blend::Plus => cs,
            Blend::Multiply => multiply(cb, cs),
            Blend::Screen => screen(cb, cs),
            Blend::Overlay => {
                if cb <= 0.5 {
                    multiply(cs, 2.0 * cb)
                } else {
                    screen(cs, 2.0 * cb - 1.0)
                }
            }
            Blend::SoftLight => {
                if cs <= 0.5 {
                    cb - (1.0 - 2.0 * cs) * cb * (1.0 - cb)
                } else {
                    let d = if cb <= 0.25 { ((16.0 * cb - 12.0) * cb + 4.0) * cb } else { cb.sqrt() };
                    cb + (2.0 * cs - 1.0) * (d - cb)
                }
            }
            Blend::ColorDodge => {
                if cb <= 0.0 {
                    0.0
                } else if cs >= 1.0 {
                    1.0
                } else {
                    (cb / (1.0 - cs)).min(1.0)
                }
            }
        }
    }

    /// One premultiplied source pixel, scaled by `k`, onto a premultiplied destination.
    #[inline(always)]
    pub fn composite(self, dst: &mut [f32], src: [f32; 4], k: f32) {
        let sa = src[3] * k;
        let da = dst[3];
        if self == Blend::Plus {
            for c in 0..4 {
                dst[c] += src[c] * k;
            }
            return;
        }
        for c in 0..3 {
            let d = dst[c];
            let s = src[c] * k;
            let cb = if da > 0.0 { d / da } else { 0.0 };
            let cs = if sa > 0.0 { s / sa } else { 0.0 };
            dst[c] = s * (1.0 - da) + d * (1.0 - sa) + sa * da * self.channel(cb, cs);
        }
        dst[3] = sa + da - sa * da;
    }
}

/// How far (in pixels) a blur of `sigma` spreads content.
pub fn reach(sigma: f32) -> i32 {
    if sigma >= 0.3 {
        (3.0 * sigma).ceil() as i32 + 1
    } else {
        0
    }
}

/// Three box sizes whose repeated application approximates a Gaussian of `sigma`
/// (Kovesi's "boxes for Gauss").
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

/// Running-sum box blur along each row, outside treated as transparent.
fn box_rows(src: &[f32], dst: &mut [f32], w: usize, h: usize, size: usize) {
    let r = size / 2;
    let inv = 1.0 / size as f32;
    for y in 0..h {
        let s = &src[y * w * 4..(y + 1) * w * 4];
        let d = &mut dst[y * w * 4..(y + 1) * w * 4];
        let mut sum = [0.0f32; 4];
        for x in 0..=r.min(w - 1) {
            for c in 0..4 {
                sum[c] += s[x * 4 + c];
            }
        }
        for x in 0..w {
            for c in 0..4 {
                d[x * 4 + c] = sum[c] * inv;
            }
            let add = x + r + 1;
            if add < w {
                for c in 0..4 {
                    sum[c] += s[add * 4 + c];
                }
            }
            if x >= r {
                let sub = x - r;
                for c in 0..4 {
                    sum[c] -= s[sub * 4 + c];
                }
            }
        }
    }
}

/// The same along columns, but walking whole rows at a time so memory is read in order.
fn box_cols(src: &[f32], dst: &mut [f32], w: usize, h: usize, size: usize, sum: &mut Vec<f32>) {
    let r = size / 2;
    let inv = 1.0 / size as f32;
    let stride = w * 4;
    sum.clear();
    sum.resize(stride, 0.0);
    for y in 0..=r.min(h - 1) {
        for (s, v) in sum.iter_mut().zip(&src[y * stride..(y + 1) * stride]) {
            *s += *v;
        }
    }
    for y in 0..h {
        for (d, s) in dst[y * stride..(y + 1) * stride].iter_mut().zip(sum.iter()) {
            *d = *s * inv;
        }
        let add = y + r + 1;
        if add < h {
            for (s, v) in sum.iter_mut().zip(&src[add * stride..(add + 1) * stride]) {
                *s += *v;
            }
        }
        if y >= r {
            let sub = y - r;
            for (s, v) in sum.iter_mut().zip(&src[sub * stride..(sub + 1) * stride]) {
                *s -= *v;
            }
        }
    }
}

/// Normalized Gaussian weights out to 3σ.
fn kernel(sigma: f32) -> Vec<f32> {
    let rad = (3.0 * sigma) as i32 + 1;
    let mut k: Vec<f32> = (-rad..=rad).map(|i| crate::math::exp(-((i * i) as f32) / (2.0 * sigma * sigma))).collect();
    let total: f32 = k.iter().sum();
    for v in &mut k {
        *v /= total;
    }
    k
}

/// A true separable Gaussian for small blurs, one pixel (four lanes) at a time: along rows each
/// output pixel sums its taps from one cached row; along columns each output row accumulates
/// whole neighbouring rows, so memory is always read in order.
fn gaussian(s: &mut Surface, r: IRect, sigma: f32, a: &mut Vec<f32>) {
    let k = kernel(sigma);
    let rad = k.len() / 2;
    let (w, h) = (r.width(), r.height());
    let stride = w * 4;
    a.clear();
    a.resize(stride * h, 0.0);
    for (j, y) in (r.y0..r.y1).enumerate() {
        let src = s.row_ref(y, r.x0, r.x1);
        if src.len() != stride {
            continue;
        }
        let dst = &mut a[j * stride..(j + 1) * stride];
        for (x, d) in dst.chunks_exact_mut(4).enumerate() {
            let lo = x.saturating_sub(rad);
            let hi = (x + rad + 1).min(w);
            let mut acc = F4::splat(0.0);
            for xi in lo..hi {
                acc = acc.add(F4::load(&src[xi * 4..]).scale(k[xi + rad - x]));
            }
            acc.store(d);
        }
    }
    for (j, y) in (r.y0..r.y1).enumerate() {
        let dst = s.row(y, r.x0, r.x1);
        if dst.len() != stride {
            continue;
        }
        let lo = j.saturating_sub(rad);
        let hi = (j + rad + 1).min(h);
        for jj in lo..hi {
            let wk = k[jj + rad - j];
            let src = &a[jj * stride..(jj + 1) * stride];
            if jj == lo {
                for (d, v) in dst.chunks_exact_mut(4).zip(src.chunks_exact(4)) {
                    F4::load(v).scale(wk).store(d);
                }
            } else {
                for (d, v) in dst.chunks_exact_mut(4).zip(src.chunks_exact(4)) {
                    F4::load(d).add(F4::load(v).scale(wk)).store(d);
                }
            }
        }
    }
}

/// Gaussian blur of the pixels in `region` (clamped to the surface): exact for small sigma,
/// three box passes for large. `a`, `b` and `sum` are scratch buffers reused between calls.
pub fn blur(s: &mut Surface, region: IRect, sigma: f32, a: &mut Vec<f32>, b: &mut Vec<f32>, sum: &mut Vec<f32>) {
    if !(sigma >= 0.3) {
        return;
    }
    let r = region.intersect(&s.rect);
    if r.is_empty() {
        return;
    }
    if sigma <= 3.0 {
        gaussian(s, r, sigma, a);
        return;
    }
    let (w, h) = (r.width(), r.height());
    a.clear();
    for y in r.y0..r.y1 {
        a.extend_from_slice(s.row_ref(y, r.x0, r.x1));
    }
    if a.len() != w * h * 4 {
        return;
    }
    b.clear();
    b.resize(w * h * 4, 0.0);
    for size in boxes(sigma) {
        box_rows(a, b, w, h, size);
        box_cols(b, a, w, h, size, sum);
    }
    for (i, y) in (r.y0..r.y1).enumerate() {
        s.row(y, r.x0, r.x1).copy_from_slice(&a[i * w * 4..(i + 1) * w * 4]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GREY: [f32; 4] = [0.5, 0.5, 0.5, 1.0];
    fn over(mode: Blend, dst: [f32; 4], src: [f32; 4], k: f32) -> [f32; 4] {
        let mut d = dst;
        mode.composite(&mut d, src, k);
        d
    }
    fn close(a: [f32; 4], b: [f32; 4]) {
        for c in 0..4 {
            assert!((a[c] - b[c]).abs() < 1e-5, "{a:?} vs {b:?}");
        }
    }

    #[test]
    fn separable_modes_match_their_definitions() {
        let d = [0.6, 0.2, 0.8, 1.0];
        let s = [0.5, 0.25, 0.75, 1.0];
        close(over(Blend::Multiply, d, s, 1.0), [0.3, 0.05, 0.6, 1.0]);
        close(over(Blend::Screen, d, s, 1.0), [0.8, 0.4, 0.95, 1.0]);
        // Overlay is hard light with the layers swapped: dark backdrops multiply, light ones screen.
        close(over(Blend::Overlay, d, s, 1.0), [0.6, 0.1, 0.9, 1.0]);
        // Color dodge divides the backdrop by the source's inverse, capped at white.
        close(over(Blend::ColorDodge, d, s, 1.0), [1.0, 0.2 / 0.75, 1.0, 1.0]);
    }

    #[test]
    fn color_dodge_edges_follow_the_spec() {
        // A black backdrop stays black; a white source burns anything else to white.
        close(over(Blend::ColorDodge, [0.0, 0.0, 0.0, 1.0], [1.0, 1.0, 1.0, 1.0], 1.0), [0.0, 0.0, 0.0, 1.0]);
        close(over(Blend::ColorDodge, [0.1, 0.1, 0.1, 1.0], [1.0, 1.0, 1.0, 1.0], 1.0), [1.0, 1.0, 1.0, 1.0]);
    }

    #[test]
    fn soft_light_of_mid_grey_changes_nothing() {
        close(over(Blend::SoftLight, [0.3, 0.6, 0.9, 1.0], GREY, 1.0), [0.3, 0.6, 0.9, 1.0]);
    }

    #[test]
    fn modes_with_nothing_under_them_are_the_source() {
        for mode in [Blend::Multiply, Blend::Screen, Blend::Overlay, Blend::SoftLight, Blend::ColorDodge] {
            close(over(mode, [0.0; 4], [0.2, 0.4, 0.6, 1.0], 1.0), [0.2, 0.4, 0.6, 1.0]);
            close(over(mode, [0.0; 4], [0.1, 0.2, 0.3, 0.5], 1.0), [0.1, 0.2, 0.3, 0.5]);
        }
    }

    #[test]
    fn a_transparent_source_changes_nothing() {
        for mode in [Blend::Multiply, Blend::Screen, Blend::Overlay, Blend::SoftLight, Blend::ColorDodge, Blend::Plus] {
            close(over(mode, [0.3, 0.2, 0.1, 0.8], [0.0; 4], 1.0), [0.3, 0.2, 0.1, 0.8]);
        }
    }

    #[test]
    fn k_scales_the_source_linearly() {
        // Half coverage of a multiply lands halfway between untouched and fully multiplied.
        let (d, s) = ([0.8, 0.4, 0.2, 1.0], [0.5, 0.5, 0.5, 1.0]);
        let full = over(Blend::Multiply, d, s, 1.0);
        let half = over(Blend::Multiply, d, s, 0.5);
        for c in 0..3 {
            assert!((half[c] - (d[c] + full[c]) / 2.0).abs() < 1e-5);
        }
    }

    #[test]
    fn plus_adds_premultiplied_values_and_alpha() {
        close(over(Blend::Plus, [0.25, 0.0, 0.0, 0.25], [0.5, 0.5, 0.0, 0.5], 0.5), [0.5, 0.25, 0.0, 0.5]);
    }

    #[test]
    fn unknown_blend_numbers_are_refused() {
        assert!(Blend::from_u32(7).is_none());
        assert_eq!(Blend::from_u32(6), Some(Blend::Plus));
    }

    #[test]
    fn blur_keeps_energy() {
        let mut s = Surface::new(IRect::new(0, 0, 64, 64));
        for y in 28..36 {
            for x in 28..36 {
                s.blend(x, y, [1.0, 1.0, 1.0, 1.0], 1.0);
            }
        }
        let before: f32 = s.px.iter().sum();
        let (mut a, mut b, mut sum) = (Vec::new(), Vec::new(), Vec::new());
        blur(&mut s, IRect::new(0, 0, 64, 64), 4.0, &mut a, &mut b, &mut sum);
        let after: f32 = s.px.iter().sum();
        assert!((before - after).abs() / before < 1e-3, "{before} vs {after}");
        assert!(s.get(32, 32)[3] < 0.9);
        // Symmetric: the blurred square is the same seen from either side.
        assert!((s.get(24, 32)[3] - s.get(39, 32)[3]).abs() < 1e-5);
        assert!((s.get(32, 24)[3] - s.get(32, 39)[3]).abs() < 1e-5);
    }
}
