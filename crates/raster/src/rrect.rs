//! Rounded rectangles: signed distance (for exact anti-aliased coverage) and the analytic
//! Gaussian shadow.

use crate::math::{erf, exp, maxf, minf};

/// A rounded rect by center and half size; radii are top-left, top-right, bottom-right,
/// bottom-left (y down).
#[derive(Clone, Copy, Debug)]
pub struct RRect {
    pub cx: f32,
    pub cy: f32,
    pub hx: f32,
    pub hy: f32,
    pub r: [f32; 4],
}

impl RRect {
    pub fn new(x: f32, y: f32, w: f32, h: f32, radii: [f32; 4]) -> RRect {
        let (w, h) = (w.max(0.0), h.max(0.0));
        let mut r = radii.map(|v| if v.is_finite() { v.max(0.0) } else { 0.0 });
        // CSS: when adjacent radii add up to more than their side, all radii shrink together.
        let side = |len: f32, a: f32, b: f32| if a + b > len && a + b > 0.0 { len / (a + b) } else { 1.0 };
        let f = side(w, r[0], r[1]).min(side(w, r[3], r[2])).min(side(h, r[0], r[3])).min(side(h, r[1], r[2]));
        for v in &mut r {
            *v *= f;
        }
        RRect { cx: x + w * 0.5, cy: y + h * 0.5, hx: w * 0.5, hy: h * 0.5, r }
    }

    /// Signed distance from `(x, y)` to the edge: negative inside.
    #[inline(always)]
    pub fn sd(&self, x: f32, y: f32) -> f32 {
        let dx = x - self.cx;
        let dy = y - self.cy;
        let r = if dx > 0.0 {
            if dy > 0.0 {
                self.r[2]
            } else {
                self.r[1]
            }
        } else if dy > 0.0 {
            self.r[3]
        } else {
            self.r[0]
        };
        let qx = dx.abs() - self.hx + r;
        let qy = dy.abs() - self.hy + r;
        let (ox, oy) = (maxf(qx, 0.0), maxf(qy, 0.0));
        (ox * ox + oy * oy).sqrt() + minf(maxf(qx, qy), 0.0) - r
    }

    /// The rect shrunk by `d` on every side, radii shrunk to match (the inner edge of a border).
    /// `None` when nothing is left.
    pub fn inset(&self, d: f32) -> Option<RRect> {
        let (hx, hy) = (self.hx - d, self.hy - d);
        if !(hx > 0.0 && hy > 0.0) {
            return None;
        }
        Some(RRect { cx: self.cx, cy: self.cy, hx, hy, r: self.r.map(|v| (v - d).max(0.0)) })
    }

    pub fn max_radius(&self) -> f32 {
        self.r[0].max(self.r[1]).max(self.r[2]).max(self.r[3])
    }

    /// True when `(x, y)` is at least `margin` inside every edge and clear of the corners.
    #[inline(always)]
    pub fn surely_inside(&self, x: f32, y: f32, margin: f32) -> bool {
        let dx = (x - self.cx).abs();
        let dy = (y - self.cy).abs();
        let rm = self.max_radius();
        (dx <= self.hx - margin && dy <= self.hy - margin - rm) || (dx <= self.hx - margin - rm && dy <= self.hy - margin)
    }
}

const SQRT_HALF: f32 = 0.707_106_77;
const INV_SQRT_2PI: f32 = 0.398_942_3;

#[inline(always)]
fn gaussian(x: f32, sigma: f32) -> f32 {
    exp(-(x * x) / (2.0 * sigma * sigma)) * INV_SQRT_2PI / sigma
}

#[inline(always)]
fn shadow_x(x: f32, y: f32, sigma: f32, corner: f32, hx: f32, hy: f32) -> f32 {
    let delta = (hy - corner - y.abs()).min(0.0);
    let curved = hx - corner + (corner * corner - delta * delta).max(0.0).sqrt();
    let k = SQRT_HALF / sigma;
    0.5 * (erf((x + curved) * k) - erf((x - curved) * k))
}

/// How much of a Gaussian-blurred rounded rect (uniform `corner` radius) covers `(x, y)`,
/// integrated analytically along x and with `samples` midpoint samples along y (after Evan
/// Wallace).
#[inline(always)]
pub fn shadow(x: f32, y: f32, cx: f32, cy: f32, hx: f32, hy: f32, corner: f32, sigma: f32, samples: u32) -> f32 {
    let x = x - cx;
    let y = y - cy;
    let span = 3.0 * sigma;
    let (low, high) = (y - hy, y + hy);
    let start = (-span).max(low).min(high);
    let end = span.max(low).min(high);
    let step = (end - start) / samples as f32;
    let mut v = 0.0;
    let mut yy = start + step * 0.5;
    for _ in 0..samples {
        v += shadow_x(x, y - yy, sigma, corner, hx, hy) * gaussian(yy, sigma) * step;
        yy += step;
    }
    v
}

/// One axis of a blurred box: the share of a Gaussian centered at `t` that falls inside
/// `-h..h`. Away from the corners a blurred rect is exactly `axis(x)·axis(y)`.
#[inline(always)]
pub fn axis(t: f32, h: f32, sigma: f32) -> f32 {
    let k = SQRT_HALF / sigma;
    0.5 * (erf((t + h) * k) - erf((t - h) * k))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sd_is_negative_inside_and_zero_on_edges() {
        let r = RRect::new(0.0, 0.0, 100.0, 50.0, [10.0; 4]);
        assert!(r.sd(50.0, 25.0) < -20.0);
        assert!(r.sd(0.0, 25.0).abs() < 1e-5);
        assert!(r.sd(150.0, 25.0) > 49.0);
    }

    #[test]
    fn radii_shrink_to_fit() {
        let r = RRect::new(0.0, 0.0, 20.0, 20.0, [30.0, 30.0, 30.0, 30.0]);
        assert!((r.r[0] - 10.0).abs() < 1e-5);
    }

    #[test]
    fn shadow_is_full_inside_and_fades_outside() {
        let v = shadow(50.0, 50.0, 50.0, 50.0, 40.0, 40.0, 8.0, 6.0, 4);
        assert!((v - 1.0).abs() < 0.01, "center {v}");
        let edge = shadow(90.0, 50.0, 50.0, 50.0, 40.0, 40.0, 8.0, 6.0, 4);
        assert!((edge - 0.5).abs() < 0.03, "edge {edge}");
        assert!(shadow(130.0, 50.0, 50.0, 50.0, 40.0, 40.0, 8.0, 6.0, 4) < 0.001);
    }

    /// Where the fast path hands over from the separable product to the full integral (the
    /// edge of a corner zone), the two must agree closely enough not to show a seam.
    #[test]
    fn separable_matches_the_integral_at_the_corner_zone_edge() {
        let (hx, hy, corner, sigma) = (800.0f32, 420.0f32, 22.0f32, 28.0f32);
        let zy = hy - corner - 2.0 * sigma;
        let mut worst = 0.0f32;
        let mut x = -900.0f32;
        while x < 900.0 {
            let sep = axis(x, hx, sigma) * axis(zy, hy, sigma);
            let full = shadow(x, zy, 0.0, 0.0, hx, hy, corner, sigma, 8);
            worst = worst.max((sep - full).abs());
            x += 3.7;
        }
        assert!(worst < 2e-3, "seam {worst}");
    }
}
