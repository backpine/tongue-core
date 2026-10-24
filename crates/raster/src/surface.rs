//! A float RGBA pixel buffer. Every surface (the frame and each layer) lives in the same
//! coordinate system: its `rect` says which pixels of that system it holds.

use crate::geom::IRect;
use crate::simd::F4;

pub struct Surface {
    pub rect: IRect,
    pub w: usize,
    /// Premultiplied RGBA, 4 floats per pixel, rows top to bottom.
    pub px: Vec<f32>,
}

impl Surface {
    pub fn new(rect: IRect) -> Surface {
        Surface::with_buffer(rect, Vec::new())
    }

    /// A surface over `rect` reusing `buf`, which must be all zeros (layers recycle their
    /// buffers and zero only what they touched).
    pub fn with_buffer(rect: IRect, mut buf: Vec<f32>) -> Surface {
        let w = rect.width();
        buf.resize(w * rect.height() * 4, 0.0);
        Surface { rect, w, px: buf }
    }

    pub fn clear(&mut self, c: [f32; 4]) {
        for p in self.px.chunks_exact_mut(4) {
            p.copy_from_slice(&c);
        }
    }

    /// Zeroes the pixels of `r` (clamped to the surface).
    pub fn zero(&mut self, r: IRect) {
        let r = r.intersect(&self.rect);
        if r.is_empty() {
            return;
        }
        for y in r.y0..r.y1 {
            for v in self.row(y, r.x0, r.x1) {
                *v = 0.0;
            }
        }
    }

    #[inline(always)]
    fn index(&self, x: i32, y: i32) -> Option<usize> {
        if x < self.rect.x0 || x >= self.rect.x1 || y < self.rect.y0 || y >= self.rect.y1 {
            return None;
        }
        Some((((y - self.rect.y0) as usize) * self.w + (x - self.rect.x0) as usize) * 4)
    }

    /// The pixels `x0..x1` of row `y` as one slice (4 floats each). The caller keeps the range
    /// inside `rect`; out-of-range requests get an empty slice.
    #[inline(always)]
    pub fn row(&mut self, y: i32, x0: i32, x1: i32) -> &mut [f32] {
        if y < self.rect.y0 || y >= self.rect.y1 || x0 < self.rect.x0 || x1 > self.rect.x1 || x1 < x0 {
            return &mut [];
        }
        let start = (((y - self.rect.y0) as usize) * self.w + (x0 - self.rect.x0) as usize) * 4;
        let end = start + ((x1 - x0) as usize) * 4;
        self.px.get_mut(start..end).unwrap_or(&mut [])
    }

    /// Read-only `row`.
    #[inline(always)]
    pub fn row_ref(&self, y: i32, x0: i32, x1: i32) -> &[f32] {
        if y < self.rect.y0 || y >= self.rect.y1 || x0 < self.rect.x0 || x1 > self.rect.x1 || x1 < x0 {
            return &[];
        }
        let start = (((y - self.rect.y0) as usize) * self.w + (x0 - self.rect.x0) as usize) * 4;
        let end = start + ((x1 - x0) as usize) * 4;
        self.px.get(start..end).unwrap_or(&[])
    }

    /// Source-over of a premultiplied color at `cov` coverage.
    #[inline(always)]
    pub fn blend(&mut self, x: i32, y: i32, c: [f32; 4], cov: f32) {
        if let Some(i) = self.index(x, y) {
            if let Some(p) = self.px.get_mut(i..i + 4) {
                crate::simd::blend(p, F4::new(c), cov);
            }
        }
    }

    /// The pixel at `(x, y)`, transparent outside the surface.
    #[inline(always)]
    pub fn get(&self, x: i32, y: i32) -> [f32; 4] {
        match self.index(x, y).and_then(|i| self.px.get(i..i + 4)) {
            Some(p) => [p[0], p[1], p[2], p[3]],
            None => [0.0; 4],
        }
    }

    /// Bilinear sample at a texel-space position in 16.16 fixed point (`(x − 0.5)·65536`, so the
    /// integer part is the left texel and the fraction its neighbour's weight). Transparent
    /// outside. Used by texture walkers that step positions with integer adds.
    #[inline(always)]
    pub fn sample_fixed(&self, u: i32, v: i32) -> F4 {
        let (ix, iy) = (u >> 16, v >> 16);
        let k = 1.0 / 65536.0;
        let tx = (u & 0xFFFF) as f32 * k;
        let ty = (v & 0xFFFF) as f32 * k;
        let r = &self.rect;
        if ix >= r.x0 && ix + 1 < r.x1 && iy >= r.y0 && iy + 1 < r.y1 {
            let i0 = (((iy - r.y0) as usize) * self.w + (ix - r.x0) as usize) * 4;
            let i1 = i0 + self.w * 4;
            if let (Some(a), Some(b)) = (self.px.get(i0..i0 + 8), self.px.get(i1..i1 + 8)) {
                let (a0, a1) = F4::load_pair(a);
                let (b0, b1) = F4::load_pair(b);
                return a0.lerp(a1, tx).lerp(b0.lerp(b1, tx), ty);
            }
        }
        let g = |x: i32, y: i32| F4::new(self.get(x, y));
        let top = g(ix, iy).lerp(g(ix + 1, iy), tx);
        let bot = g(ix, iy + 1).lerp(g(ix + 1, iy + 1), tx);
        top.lerp(bot, ty)
    }

    /// Bilinear sample at a continuous position (pixel centers at +0.5); transparent outside, so
    /// the edges of whatever was drawn fade out over one pixel.
    #[inline(always)]
    pub fn sample(&self, x: f32, y: f32) -> F4 {
        let fx = x - 0.5;
        let fy = y - 0.5;
        let (ix, iy) = (crate::image::floor(fx), crate::image::floor(fy));
        let tx = fx - ix as f32;
        let ty = fy - iy as f32;
        // Common case: all four texels inside; two slices, no per-texel bounds checks.
        if ix >= self.rect.x0 && ix + 1 < self.rect.x1 && iy >= self.rect.y0 && iy + 1 < self.rect.y1 {
            let i0 = (((iy - self.rect.y0) as usize) * self.w + (ix - self.rect.x0) as usize) * 4;
            let i1 = i0 + self.w * 4;
            if let (Some(a), Some(b)) = (self.px.get(i0..i0 + 8), self.px.get(i1..i1 + 8)) {
                let (a0, a1) = F4::load_pair(a);
                let (b0, b1) = F4::load_pair(b);
                return a0.lerp(a1, tx).lerp(b0.lerp(b1, tx), ty);
            }
        }
        let g = |x: i32, y: i32| F4::new(self.get(x, y));
        let top = g(ix, iy).lerp(g(ix + 1, iy), tx);
        let bot = g(ix, iy + 1).lerp(g(ix + 1, iy + 1), tx);
        top.lerp(bot, ty)
    }
}
