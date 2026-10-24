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
