//! Skip transparent tiles of large hollow borders. A retained tile uses the original
//! fragment shader, clip stack, paint, depth and draw order. The same test applies to
//! a perspective composite only when a single border supplied all its source pixels.
use raster::geom::{Affine, Homography, IRect};
use raster::rrect::RRect;

#[derive(Clone, Copy)]
pub(super) struct Border {
    inverse: Affine,
    outer: RRect,
    inner: RRect,
    margin: f64,
}

// Enclose all possible samples from a tile. Evaluate bounds in double precision
// and widen each dot product for the shader's single-precision rounding.
#[derive(Clone, Copy)]
struct Span {
    center: f64,
    radius: f64,
}

impl Span {
    fn pixels(start: i32, end: i32) -> Self {
        Self {
            center: (f64::from(start) + f64::from(end)) * 0.5,
            radius: f64::from(end - start) * 0.5,
        }
    }

    fn map(x: Self, y: Self, a: f32, b: f32, c: f32) -> Self {
        let (a, b, c) = (f64::from(a), f64::from(b), f64::from(c));
        let radius = a.abs() * x.radius + b.abs() * y.radius;
        let magnitude = (a * x.center).abs() + (b * y.center).abs() + c.abs() + radius;
        Self {
            center: a * x.center + b * y.center + c,
            radius: radius + magnitude * 1e-6,
        }
    }

    fn projected(self, w: Self) -> Self {
        let center = self.center / w.center;
        // |a/w - a0/w0| <= (da + |a0/w0| dw) / min(w). Include both
        // neighbouring source texels used by bilinear layer sampling.
        let radius = (self.radius + center.abs() * w.radius) / (w.center - w.radius);
        Self {
            center,
            radius: radius + (center.abs() + radius) * 1e-6 + 1.0,
        }
    }
}

impl Border {
    pub(super) fn new(inverse: Affine, outer: RRect, width: f32, scale: f32) -> Option<Self> {
        let inner = outer.inset(width)?;
        let r = outer.r[0];
        // With equal corners, signed distance increases monotonically with both
        // absolute offsets from the center, for the outer and inner rectangles.
        if !(width > 0.0 && scale > 0.0 && outer.r == [r; 4] && r <= outer.hx.min(outer.hy)) {
            return None;
        }
        let size = outer.hx.max(outer.hy);
        if size * scale < 96.0 || width * 4.0 > outer.hx.min(outer.hy) || size > 65536.0 {
            return None;
        }
        Some(Self {
            inverse,
            outer,
            inner,
            margin: 1.0 / f64::from(scale) + 0.25,
        })
    }

    fn empty(&self, tile: IRect, projection: Option<&Homography>) -> bool {
        let mut x = Span::pixels(tile.x0, tile.x1);
        let mut y = Span::pixels(tile.y0, tile.y1);
        if let Some(h) = projection {
            let m = &h.m;
            let w = Span::map(x, y, m[6], m[7], m[8]);
            if w.center - w.radius <= 1e-6 {
                return false;
            }
            (x, y) = (
                Span::map(x, y, m[0], m[1], m[2]).projected(w),
                Span::map(x, y, m[3], m[4], m[5]).projected(w),
            );
        }
        let t = self.inverse;
        let u = Span::map(x, y, t.a, t.c, t.e);
        let v = Span::map(x, y, t.b, t.d, t.f);
        let dx = (u.center - f64::from(self.outer.cx)).abs();
        let dy = (v.center - f64::from(self.outer.cy)).abs();
        // The closest point misses the shape or the farthest point lies
        // completely in its hole. Keep the entire antialiasing fringe.
        distance(
            self.outer,
            (dx - u.radius).max(0.0),
            (dy - v.radius).max(0.0),
        ) > self.margin
            || distance(self.inner, dx + u.radius, dy + v.radius) < -self.margin
    }

    pub(super) fn tiles(
        &self,
        b: IRect,
        projection: Option<&Homography>,
        emit: &mut impl FnMut(IRect),
    ) {
        if self.empty(b, projection) {
            return;
        }
        let (w, h) = (b.x1 - b.x0, b.y1 - b.y0);
        if w.max(h) <= 48 {
            emit(b);
        } else if w > h {
            let middle = b.x0 + w / 2;
            self.tiles(IRect { x1: middle, ..b }, projection, emit);
            self.tiles(IRect { x0: middle, ..b }, projection, emit);
        } else {
            let middle = b.y0 + h / 2;
            self.tiles(IRect { y1: middle, ..b }, projection, emit);
            self.tiles(IRect { y0: middle, ..b }, projection, emit);
        }
    }
}

fn distance(rect: RRect, dx: f64, dy: f64) -> f64 {
    let r = f64::from(rect.r[0]);
    let x = dx - f64::from(rect.hx) + r;
    let y = dy - f64::from(rect.hy) + r;
    let (a, b) = (x.max(0.0), y.max(0.0));
    (a * a + b * b).sqrt() + x.max(y).min(0.0) - r
}

#[cfg(test)]
mod tests {
    use super::*;

    // Use the rasterizer's original signed distances at every pixel center.
    // A projected pixel may get coverage from any of four source texels.
    fn verify(border: Border, scale: f32, projection: Option<&Homography>) {
        let bounds = IRect::new(-249, -187, 256, 192);
        let mut kept = vec![false; bounds.width() * bounds.height()];
        let index = |x: i32, y: i32| {
            usize::try_from(y - bounds.y0).unwrap() * bounds.width()
                + usize::try_from(x - bounds.x0).unwrap()
        };
        border.tiles(bounds, projection, &mut |tile| {
            assert!(bounds.contains(&tile));
            for y in tile.y0..tile.y1 {
                for x in tile.x0..tile.x1 {
                    assert!(
                        !std::mem::replace(&mut kept[index(x, y)], true),
                        "overlap at {x},{y}"
                    );
                }
            }
        });
        let count = kept.iter().filter(|&&b| b).count();
        assert!(
            count > 0 && count < kept.len() / 2,
            "{count} retained pixels"
        );
        let covered = |x, y| {
            let (u, v) = border.inverse.apply(x, y);
            border.outer.sd(u, v) * scale < 0.5 && border.inner.sd(u, v) * scale > -0.5
        };
        for y in bounds.y0..bounds.y1 {
            for x in bounds.x0..bounds.x1 {
                if kept[index(x, y)] {
                    continue;
                }
                let center = |i| f32::from(i16::try_from(i).unwrap()) + 0.5;
                let (px, py) = (center(x), center(y));
                if let Some(h) = projection {
                    let Some((u, v)) = h.apply(px, py) else {
                        continue;
                    };
                    let (a, b) = ((u - 0.5).floor() + 0.5, (v - 0.5).floor() + 0.5);
                    for sy in [b, b + 1.0] {
                        for sx in [a, a + 1.0] {
                            assert!(!covered(sx, sy), "missing sample for {x},{y}");
                        }
                    }
                } else {
                    assert!(!covered(px, py), "missing pixel at {x},{y}");
                }
            }
        }
    }

    #[test]
    fn disjoint_tiles_preserve_edges_and_bilinear_taps() {
        let h = Homography {
            m: [1.0, -0.04, 7.7, 0.13, 1.1, -6.5, 0.0008, 0.0003, 1.0],
        };
        for (r, width, angle, scale) in [
            (0., 2., 0.0_f32, 1.),
            (45., 0.75, 0.67, 1.25),
            (105., 6., 1.7, 0.8),
        ] {
            let (s, c) = angle.sin_cos();
            let t = Affine {
                a: c * scale,
                b: s * scale,
                c: -s * scale,
                d: c * scale,
                e: 22.5,
                f: -31.75,
            };
            let rr = RRect::new(-149.5, -105., 300., 210., [r; 4]);
            let border = Border::new(t.invert().unwrap(), rr, width, scale).unwrap();
            verify(border, scale, None);
            verify(border, scale, Some(&h));
        }
    }

    #[test]
    fn uncertain_or_dense_regions_stay_intact() {
        let rr = RRect::new(0., 0., 384., 256., [15.; 4]);
        let make = |r, w, s| Border::new(Affine::IDENTITY, r, w, s);
        assert!(make(
            RRect {
                r: [1., 2., 3., 4.],
                ..rr
            },
            2.,
            1.
        )
        .is_none());
        assert!(make(rr, 60., 1.).is_none());
        assert!(make(rr, 2., 0.25).is_none());
        let h = Homography {
            m: [1., 0., 0., 0., 1., 0., 0.01, 0., 0.],
        };
        assert!(!make(rr, 2., 1.)
            .unwrap()
            .empty(IRect::new(-8, 0, 8, 20), Some(&h)));
    }
}
