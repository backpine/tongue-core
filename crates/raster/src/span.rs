//! Row spans: which pixels of a row an op touches, and which of those it covers completely.
//!
//! Every shape the raster fills (rounded rects, clips, image frames) is convex, so along any
//! row its coverage rises from 0, holds at exactly 1, and falls back to 0. Scanning in from
//! both ends finds those boundaries after evaluating only the edge pixels; everything between
//! is a solid run that needs no coverage math at all. The product of several convex coverages
//! (a shape inside nested clips) keeps the property: its solid run is the intersection of the
//! solid runs.

use crate::clip::{self, Clip};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Span {
    /// Nothing is covered outside `lo..hi`.
    pub lo: i32,
    pub hi: i32,
    /// Coverage is exactly 1 inside `solid_lo..solid_hi` (empty when equal).
    pub solid_lo: i32,
    pub solid_hi: i32,
}

impl Span {
    pub fn full(x0: i32, x1: i32) -> Span {
        Span { lo: x0, hi: x1, solid_lo: x0, solid_hi: x1 }
    }

    pub fn is_empty(&self) -> bool {
        self.hi <= self.lo
    }

    pub fn intersect(&self, o: &Span) -> Span {
        let lo = self.lo.max(o.lo);
        let hi = self.hi.min(o.hi).max(lo);
        let solid_lo = self.solid_lo.max(o.solid_lo).max(lo).min(hi);
        let solid_hi = self.solid_hi.min(o.solid_hi).min(hi).max(solid_lo);
        Span { lo, hi, solid_lo, solid_hi }
    }

    #[inline(always)]
    pub fn solid(&self, x: i32) -> bool {
        x >= self.solid_lo && x < self.solid_hi
    }
}

/// The span of a convex coverage function over `x0..x1`, evaluating only edge pixels.
#[inline(always)]
pub fn scan(x0: i32, x1: i32, cov: impl Fn(i32) -> f32) -> Span {
    let mut lo = x0;
    while lo < x1 && cov(lo) <= 0.0 {
        lo += 1;
    }
    let mut hi = x1;
    while hi > lo && cov(hi - 1) <= 0.0 {
        hi -= 1;
    }
    let mut solid_lo = lo;
    while solid_lo < hi && cov(solid_lo) < 1.0 {
        solid_lo += 1;
    }
    let mut solid_hi = hi;
    while solid_hi > solid_lo && cov(solid_hi - 1) < 1.0 {
        solid_hi -= 1;
    }
    Span { lo, hi, solid_lo, solid_hi }
}

/// The span of the clip stack along row `y` (pixel center `fy`) within `x0..x1`.
#[inline(always)]
pub fn clip_row(clips: &[Clip], fy: f32, x0: i32, x1: i32) -> Span {
    if clips.is_empty() {
        return Span::full(x0, x1);
    }
    scan(x0, x1, |x| clip::coverage(clips, x as f32 + 0.5, fy))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scan_finds_edges_and_solid_run() {
        let cov = |x: i32| match x {
            0..=2 => 0.0,
            3 => 0.4,
            4..=10 => 1.0,
            11 => 0.7,
            _ => 0.0,
        };
        assert_eq!(scan(0, 20, cov), Span { lo: 3, hi: 12, solid_lo: 4, solid_hi: 11 });
        let thin = |x: i32| if x == 5 { 0.5 } else { 0.0 };
        let s = scan(0, 20, thin);
        assert_eq!((s.lo, s.hi), (5, 6));
        assert_eq!(s.solid_lo, s.solid_hi);
    }

    #[test]
    fn intersect_keeps_solid_inside() {
        let a = Span { lo: 0, hi: 10, solid_lo: 2, solid_hi: 8 };
        let b = Span { lo: 5, hi: 20, solid_lo: 9, solid_hi: 15 };
        let c = a.intersect(&b);
        assert_eq!((c.lo, c.hi), (5, 10));
        assert_eq!(c.solid_lo, c.solid_hi);
    }
}
