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
