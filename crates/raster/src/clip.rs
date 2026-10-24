//! The clip stack: rounded rects in their own local space, evaluated per pixel.

use crate::geom::{Affine, IRect};
use crate::math::clampf;
use crate::rrect::RRect;

pub struct Clip {
    pub rrect: RRect,
    /// Surface pixels → the clip's local space.
    pub inv: Affine,
    /// Surface pixels per local unit, to turn local distances into pixel coverage.
    pub scale: f32,
    pub bounds: IRect,
}

impl Clip {
    #[inline(always)]
    pub fn coverage(&self, px: f32, py: f32) -> f32 {
        let (lx, ly) = self.inv.apply(px, py);
        clampf(0.5 - self.rrect.sd(lx, ly) * self.scale, 0.0, 1.0)
    }
}

/// The pixels any clip in the stack still lets through.
pub fn bounds(clips: &[Clip]) -> IRect {
    clips.iter().fold(IRect::ALL, |acc, c| acc.intersect(&c.bounds))
}

/// Coverage of the whole stack at a pixel center.
#[inline(always)]
pub fn coverage(clips: &[Clip], px: f32, py: f32) -> f32 {
    let mut c = 1.0;
    for clip in clips {
        c *= clip.coverage(px, py);
        if c <= 0.0 {
            return 0.0;
        }
    }
    c
}
