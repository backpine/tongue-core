//! Transforms and integer pixel rectangles.

/// `x' = a·x + c·y + e`, `y' = b·x + d·y + f` (the canvas convention).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Affine {
    pub a: f32,
    pub b: f32,
    pub c: f32,
    pub d: f32,
    pub e: f32,
    pub f: f32,
}

impl Affine {
    pub const IDENTITY: Affine = Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 };

    #[inline(always)]
    pub fn apply(&self, x: f32, y: f32) -> (f32, f32) {
        (self.a * x + self.c * y + self.e, self.b * x + self.d * y + self.f)
    }

    pub fn det(&self) -> f32 {
        self.a * self.d - self.b * self.c
    }

    pub fn invert(&self) -> Option<Affine> {
        let det = self.det();
        if !(det.abs() > 1e-12) || !det.is_finite() {
            return None;
        }
        let id = 1.0 / det;
        Some(Affine {
            a: self.d * id,
            b: -self.b * id,
            c: -self.c * id,
            d: self.a * id,
            e: (self.c * self.f - self.d * self.e) * id,
            f: (self.b * self.e - self.a * self.f) * id,
        })
    }

    /// How many surface pixels one local unit spans (exact for similarity transforms).
    pub fn scale(&self) -> f32 {
        self.det().abs().sqrt()
    }

    /// `self` first, then `outer`.
    pub fn then(&self, outer: &Affine) -> Affine {
        let o = outer;
        Affine {
            a: o.a * self.a + o.c * self.b,
            b: o.b * self.a + o.d * self.b,
            c: o.a * self.c + o.c * self.d,
            d: o.b * self.c + o.d * self.d,
            e: o.a * self.e + o.c * self.f + o.e,
            f: o.b * self.e + o.d * self.f + o.f,
        }
    }

    /// The device-space bounding box of a local rect, grown by `margin` device pixels.
    pub fn bounds(&self, x: f32, y: f32, w: f32, h: f32, margin: f32) -> IRect {
        let pts = [self.apply(x, y), self.apply(x + w, y), self.apply(x, y + h), self.apply(x + w, y + h)];
        let mut lo = (f32::INFINITY, f32::INFINITY);
        let mut hi = (f32::NEG_INFINITY, f32::NEG_INFINITY);
        for (px, py) in pts {
            lo = (lo.0.min(px), lo.1.min(py));
            hi = (hi.0.max(px), hi.1.max(py));
        }
        IRect::around(lo.0 - margin, lo.1 - margin, hi.0 + margin, hi.1 + margin)
    }
}

/// A 3×3 projective map, row-major.
#[derive(Clone, Copy, Debug)]
pub struct Homography {
    pub m: [f32; 9],
}

impl Homography {
    #[inline(always)]
    pub fn apply(&self, x: f32, y: f32) -> Option<(f32, f32)> {
        let m = &self.m;
        let w = m[6] * x + m[7] * y + m[8];
        if !(w > 1e-6) {
            return None;
        }
        Some(((m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w))
    }

    pub fn invert(&self) -> Option<Homography> {
        let [a, b, c, d, e, f, g, h, i] = self.m;
        let co = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
        let det = a * co[0] + b * co[3] + c * co[6];
        if !(det.abs() > 1e-12) || !det.is_finite() {
            return None;
        }
        let id = 1.0 / det;
        Some(Homography { m: co.map(|v| v * id) })
    }
}

/// Half-open pixel rect `[x0, x1) × [y0, y1)`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct IRect {
    pub x0: i32,
    pub y0: i32,
    pub x1: i32,
    pub y1: i32,
}

impl IRect {
    pub const EMPTY: IRect = IRect { x0: 0, y0: 0, x1: 0, y1: 0 };
    /// Large enough to never limit anything on its own.
    pub const ALL: IRect = IRect { x0: -(1 << 24), y0: -(1 << 24), x1: 1 << 24, y1: 1 << 24 };

    pub fn new(x0: i32, y0: i32, x1: i32, y1: i32) -> IRect {
        IRect { x0, y0, x1, y1 }
    }

    /// The pixels touched by a float box (rounded out). Non-finite input gives an empty rect.
    pub fn around(x0: f32, y0: f32, x1: f32, y1: f32) -> IRect {
        if !(x0.is_finite() && y0.is_finite() && x1.is_finite() && y1.is_finite()) {
            return IRect::EMPTY;
        }
        let lim = (1 << 24) as f32;
        let fl = |v: f32| v.max(-lim).min(lim).floor() as i32;
        let ce = |v: f32| v.max(-lim).min(lim).ceil() as i32;
        IRect { x0: fl(x0), y0: fl(y0), x1: ce(x1), y1: ce(y1) }
    }

    pub fn is_empty(&self) -> bool {
        self.x1 <= self.x0 || self.y1 <= self.y0
    }

    pub fn intersect(&self, o: &IRect) -> IRect {
        IRect { x0: self.x0.max(o.x0), y0: self.y0.max(o.y0), x1: self.x1.min(o.x1), y1: self.y1.min(o.y1) }
    }

    /// The smallest rect holding both (an empty rect adds nothing).
    pub fn union(&self, o: &IRect) -> IRect {
        if self.is_empty() {
            return *o;
        }
        if o.is_empty() {
            return *self;
        }
        IRect { x0: self.x0.min(o.x0), y0: self.y0.min(o.y0), x1: self.x1.max(o.x1), y1: self.y1.max(o.y1) }
    }

    pub fn grow(&self, d: i32) -> IRect {
        if self.is_empty() {
            return *self;
        }
        IRect { x0: self.x0 - d, y0: self.y0 - d, x1: self.x1 + d, y1: self.y1 + d }
    }

    pub fn contains(&self, o: &IRect) -> bool {
        o.x0 >= self.x0 && o.y0 >= self.y0 && o.x1 <= self.x1 && o.y1 <= self.y1
    }

    pub fn width(&self) -> usize {
        (self.x1 - self.x0).max(0) as usize
    }

    pub fn height(&self) -> usize {
        (self.y1 - self.y0).max(0) as usize
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn affine_inverse_round_trips() {
        let m = Affine { a: 2.0, b: 0.5, c: -0.3, d: 1.5, e: 10.0, f: -4.0 };
        let inv = m.invert().unwrap();
        let (x, y) = m.apply(3.0, 7.0);
        let (bx, by) = inv.apply(x, y);
        assert!((bx - 3.0).abs() < 1e-4 && (by - 7.0).abs() < 1e-4);
    }

    #[test]
    fn homography_inverse_round_trips() {
        let h = Homography { m: [1.1, 0.1, 5.0, -0.05, 0.9, 3.0, 0.0002, -0.0001, 1.0] };
        let inv = h.invert().unwrap();
        let (x, y) = h.apply(100.0, 50.0).unwrap();
        let (bx, by) = inv.apply(x, y).unwrap();
        assert!((bx - 100.0).abs() < 1e-2 && (by - 50.0).abs() < 1e-2);
    }
}
