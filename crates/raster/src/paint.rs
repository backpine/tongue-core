//! Paints: a solid color or a gradient evaluated in the shape's local space.

#[derive(Clone, Copy, Debug)]
pub struct Stop {
    pub offset: f32,
    pub color: [f32; 4],
}

#[derive(Clone, Debug)]
pub enum Paint {
    Solid([f32; 4]),
    Linear { x0: f32, y0: f32, dx: f32, dy: f32, inv_len2: f32, stops: Vec<Stop> },
    Radial { cx: f32, cy: f32, irx: f32, iry: f32, stops: Vec<Stop> },
    /// A color through fractal noise: everywhere below `threshold` (feathered by `soft`), or with
    /// `band`, only near it.
    Noise { ridged: bool, band: bool, inv_size: f32, threshold: f32, soft: f32, color: [f32; 4] },
}

/// A repeatable random value in 0..1 for a grid point: integer mixing only, so every host agrees.
#[inline(always)]
fn noise_hash(ix: i32, iy: i32) -> f32 {
    let mut h = (ix as u32).wrapping_mul(0x27D4_EB2D) ^ (iy as u32).wrapping_mul(0x1656_67B1);
    h ^= h >> 15;
    h = h.wrapping_mul(0x2C1B_3C6D);
    h ^= h >> 12;
    h = h.wrapping_mul(0x297A_2D39);
    h ^= h >> 15;
    (h & 0x00FF_FFFF) as f32 / 16_777_215.0
}

/// Smoothly interpolated value noise.
#[inline(always)]
fn noise_value(x: f32, y: f32) -> f32 {
    let (ix, iy) = (crate::image::floor(x), crate::image::floor(y));
    let (tx, ty) = (x - ix as f32, y - iy as f32);
    let (ux, uy) = (tx * tx * (3.0 - 2.0 * tx), ty * ty * (3.0 - 2.0 * ty));
    let (a, b) = (noise_hash(ix, iy), noise_hash(ix + 1, iy));
    let (c, d) = (noise_hash(ix, iy + 1), noise_hash(ix + 1, iy + 1));
    let top = a + (b - a) * ux;
    let bot = c + (d - c) * ux;
    top + (bot - top) * uy
}

/// Five octaves of noise, spread to cover most of 0..1 so a threshold sweep uses all of its time.
pub fn noise_at(x: f32, y: f32, ridged: bool) -> f32 {
    let (mut sum, mut amp, mut px, mut py) = (0.0f32, 0.5f32, x, y);
    for _ in 0..5 {
        let v = noise_value(px, py);
        let v = if ridged { 1.0 - (2.0 * v - 1.0).abs() } else { v };
        sum += v * amp;
        amp *= 0.5;
        px = px * 2.02 + 17.3;
        py = py * 2.02 + 9.1;
    }
    // Five octaves sum to at most 0.96875; a typical spread is much narrower, around its middle.
    let middle = if ridged { 0.62 } else { 0.484 };
    let n = (sum - middle) * 2.4 + 0.5;
    if n < 0.0 {
        0.0
    } else if n > 1.0 {
        1.0
    } else {
        n
    }
}

#[inline(always)]
fn smooth_edge(a: f32, b: f32, v: f32) -> f32 {
    let t = (v - a) / (b - a);
    let t = if t < 0.0 {
        0.0
    } else if t > 1.0 {
        1.0
    } else {
        t
    };
    t * t * (3.0 - 2.0 * t)
}

/// A noise paint's color at a point in its local space.
#[inline(always)]
pub fn noise_color(x: f32, y: f32, ridged: bool, band: bool, inv_size: f32, threshold: f32, soft: f32, color: [f32; 4]) -> [f32; 4] {
    let n = noise_at(x * inv_size, y * inv_size, ridged);
    let k = if band {
        let d = 1.0 - ((n - threshold) / soft).abs();
        if d > 0.0 {
            d * d
        } else {
            0.0
        }
    } else {
        1.0 - smooth_edge(threshold - soft, threshold + soft, n)
    };
    [color[0] * k, color[1] * k, color[2] * k, color[3] * k]
}

impl Paint {
    pub fn linear(x0: f32, y0: f32, x1: f32, y1: f32, stops: Vec<Stop>) -> Paint {
        let (dx, dy) = (x1 - x0, y1 - y0);
        let len2 = dx * dx + dy * dy;
        let inv_len2 = if len2 > 1e-12 { 1.0 / len2 } else { 0.0 };
        Paint::Linear { x0, y0, dx, dy, inv_len2, stops: sorted(stops) }
    }

    pub fn radial(cx: f32, cy: f32, rx: f32, ry: f32, stops: Vec<Stop>) -> Paint {
        let inv = |r: f32| if r.abs() > 1e-6 { 1.0 / r.abs() } else { 1e6 };
        Paint::Radial { cx, cy, irx: inv(rx), iry: inv(ry), stops: sorted(stops) }
    }

    /// The color when it does not depend on position.
    #[inline(always)]
    pub fn solid(&self) -> Option<[f32; 4]> {
        match self {
            Paint::Solid(c) => Some(*c),
            _ => None,
        }
    }

    #[inline(always)]
    pub fn at(&self, x: f32, y: f32) -> [f32; 4] {
        match self {
            Paint::Solid(c) => *c,
            Paint::Linear { x0, y0, dx, dy, inv_len2, stops } => ramp(stops, ((x - x0) * dx + (y - y0) * dy) * inv_len2),
            Paint::Radial { cx, cy, irx, iry, stops } => {
                let (u, v) = ((x - cx) * irx, (y - cy) * iry);
                ramp(stops, (u * u + v * v).sqrt())
            }
            Paint::Noise { ridged, band, inv_size, threshold, soft, color } => noise_color(x, y, *ridged, *band, *inv_size, *threshold, *soft, *color),
        }
    }

    /// The same paint with every color scaled (for opacity).
    pub fn faded(&self, k: f32) -> Paint {
        let fade = |c: [f32; 4]| [c[0] * k, c[1] * k, c[2] * k, c[3] * k];
        let fade_stops = |s: &Vec<Stop>| s.iter().map(|s| Stop { offset: s.offset, color: fade(s.color) }).collect();
        match self {
            Paint::Solid(c) => Paint::Solid(fade(*c)),
            Paint::Linear { x0, y0, dx, dy, inv_len2, stops } => Paint::Linear { x0: *x0, y0: *y0, dx: *dx, dy: *dy, inv_len2: *inv_len2, stops: fade_stops(stops) },
            Paint::Radial { cx, cy, irx, iry, stops } => Paint::Radial { cx: *cx, cy: *cy, irx: *irx, iry: *iry, stops: fade_stops(stops) },
            Paint::Noise { ridged, band, inv_size, threshold, soft, color } => Paint::Noise { ridged: *ridged, band: *band, inv_size: *inv_size, threshold: *threshold, soft: *soft, color: fade(*color) },
        }
    }
}

/// Offsets must not go backwards; a later stop that does is moved up to its predecessor (the
/// CSS rule).
fn sorted(mut stops: Vec<Stop>) -> Vec<Stop> {
    let mut last = f32::NEG_INFINITY;
    for s in &mut stops {
        if s.offset < last {
            s.offset = last;
        }
        last = s.offset;
    }
    stops
}

#[inline(always)]
pub fn ramp(stops: &[Stop], t: f32) -> [f32; 4] {
    let first = match stops.first() {
        Some(s) => s,
        None => return [0.0; 4],
    };
    if !(t > first.offset) {
        return first.color;
    }
    for pair in stops.windows(2) {
        let (a, b) = (&pair[0], &pair[1]);
        if t <= b.offset {
            let span = b.offset - a.offset;
            let k = if span > 1e-9 { (t - a.offset) / span } else { 1.0 };
            let mut out = [0.0; 4];
            for i in 0..4 {
                out[i] = a.color[i] + (b.color[i] - a.color[i]) * k;
            }
            return out;
        }
    }
    stops.last().map_or([0.0; 4], |s| s.color)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linear_ramp_interpolates_and_clamps() {
        let p = Paint::linear(0.0, 0.0, 10.0, 0.0, vec![Stop { offset: 0.0, color: [0.0, 0.0, 0.0, 1.0] }, Stop { offset: 1.0, color: [1.0, 1.0, 1.0, 1.0] }]);
        assert!((p.at(5.0, 3.0)[0] - 0.5).abs() < 1e-6);
        assert_eq!(p.at(-5.0, 0.0)[0], 0.0);
        assert_eq!(p.at(50.0, 0.0)[0], 1.0);
    }
}

#[cfg(test)]
mod noise_tests {
    use super::*;

    #[test]
    fn noise_is_repeatable_and_in_range() {
        for i in 0..2000 {
            let (x, y) = (i as f32 * 0.37 - 80.0, i as f32 * 0.11 + 3.0);
            for ridged in [false, true] {
                let v = noise_at(x, y, ridged);
                assert!((0.0..=1.0).contains(&v), "{v}");
                assert_eq!(v.to_bits(), noise_at(x, y, ridged).to_bits());
            }
        }
    }

    #[test]
    fn noise_spreads_over_most_of_its_range() {
        for ridged in [false, true] {
            let values: Vec<f32> = (0..20000).map(|i| noise_at(i as f32 * 0.173, (i % 257) as f32 * 0.91, ridged)).collect();
            let low = values.iter().filter(|v| **v < 0.2).count();
            let high = values.iter().filter(|v| **v > 0.8).count();
            assert!(low > 200, "ridged {ridged}: only {low} low values");
            assert!(high > 200, "ridged {ridged}: only {high} high values");
        }
    }

    #[test]
    fn a_threshold_sweep_goes_from_nothing_to_everything() {
        let at = |t: f32| noise_color(40.5, 80.5, false, false, 1.0 / 50.0, t, 0.03, [1.0; 4])[3];
        assert_eq!(at(-0.04), 0.0);
        assert_eq!(at(1.04), 1.0);
    }

    #[test]
    fn a_band_only_lights_near_the_threshold() {
        let n = noise_at(40.5 / 50.0, 80.5 / 50.0, false);
        let at = |t: f32| noise_color(40.5, 80.5, false, true, 1.0 / 50.0, t, 0.05, [1.0; 4])[3];
        assert!(at(n) > 0.99);
        assert_eq!(at(n + 0.2), 0.0);
        assert_eq!(at(n - 0.2), 0.0);
    }
}
