//! Paths: flattening curves into device-space line segments, and turning segments into
//! per-pixel coverage.
//!
//! Nonzero fills use an accumulation buffer (the font-rs method): every segment adds its signed
//! area to the cells it crosses, a running sum along each row gives the winding-weighted
//! coverage. It is exact for non-overlapping contours and very fast, which matters because
//! every glyph goes through it. Even-odd fills use 16 sub-scanlines per pixel row with exact
//! horizontal coverage, which handles any self-overlap correctly.

use crate::geom::{Affine, IRect};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Verb {
    Move(f32, f32),
    Line(f32, f32),
    Quad(f32, f32, f32, f32),
    Cubic(f32, f32, f32, f32, f32, f32),
    Close,
}

#[derive(Clone, Copy, Debug)]
pub struct Seg {
    pub x0: f32,
    pub y0: f32,
    pub x1: f32,
    pub y1: f32,
}

/// Flatness in device pixels: how far a flattened curve may stray from the true curve.
const TOLERANCE: f32 = 0.1;

fn steps(dd: f32, factor: f32) -> u32 {
    let n = (factor * dd / TOLERANCE).sqrt().ceil();
    if n.is_finite() {
        (n as u32).clamp(1, 256)
    } else {
        1
    }
}

/// Appends the path's device-space segments to `out`, closing every subpath. Returns false
/// (and appends nothing) if any point is not finite.
pub fn flatten(verbs: &[Verb], m: &Affine, out: &mut Vec<Seg>) -> bool {
    let start_len = out.len();
    let mut start = (0.0f32, 0.0f32);
    let mut cur = (0.0f32, 0.0f32);
    let mut open = false;
    let push = |out: &mut Vec<Seg>, a: (f32, f32), b: (f32, f32)| {
        if a != b {
            out.push(Seg { x0: a.0, y0: a.1, x1: b.0, y1: b.1 });
        }
    };
    for v in verbs {
        match *v {
            Verb::Move(x, y) => {
                if open {
                    push(out, cur, start);
                }
                let p = m.apply(x, y);
                start = p;
                cur = p;
                open = true;
            }
            Verb::Line(x, y) => {
                let p = m.apply(x, y);
                push(out, cur, p);
                cur = p;
                open = true;
            }
            Verb::Quad(cx, cy, x, y) => {
                let c = m.apply(cx, cy);
                let p = m.apply(x, y);
                let ddx = cur.0 - 2.0 * c.0 + p.0;
                let ddy = cur.1 - 2.0 * c.1 + p.1;
                let n = steps((ddx * ddx + ddy * ddy).sqrt(), 0.25);
                let mut prev = cur;
                for i in 1..=n {
                    let t = i as f32 / n as f32;
                    let u = 1.0 - t;
                    let q = if i == n { p } else { (u * u * cur.0 + 2.0 * u * t * c.0 + t * t * p.0, u * u * cur.1 + 2.0 * u * t * c.1 + t * t * p.1) };
                    push(out, prev, q);
                    prev = q;
                }
                cur = p;
                open = true;
            }
            Verb::Cubic(c1x, c1y, c2x, c2y, x, y) => {
                let c1 = m.apply(c1x, c1y);
                let c2 = m.apply(c2x, c2y);
                let p = m.apply(x, y);
                let d1 = ((cur.0 - 2.0 * c1.0 + c2.0).powi(2) + (cur.1 - 2.0 * c1.1 + c2.1).powi(2)).sqrt();
                let d2 = ((c1.0 - 2.0 * c2.0 + p.0).powi(2) + (c1.1 - 2.0 * c2.1 + p.1).powi(2)).sqrt();
                let n = steps(d1.max(d2), 0.75);
                let mut prev = cur;
                for i in 1..=n {
                    let t = i as f32 / n as f32;
                    let u = 1.0 - t;
                    let (b0, b1, b2, b3) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
                    let q = if i == n { p } else { (b0 * cur.0 + b1 * c1.0 + b2 * c2.0 + b3 * p.0, b0 * cur.1 + b1 * c1.1 + b2 * c2.1 + b3 * p.1) };
                    push(out, prev, q);
                    prev = q;
                }
                cur = p;
                open = true;
            }
            Verb::Close => {
                if open {
                    push(out, cur, start);
                }
                cur = start;
                open = false;
            }
        }
    }
    if open {
        push(out, cur, start);
    }
    let finite = out[start_len..].iter().all(|s| s.x0.is_finite() && s.y0.is_finite() && s.x1.is_finite() && s.y1.is_finite());
    if !finite {
        out.truncate(start_len);
    }
    finite
}

/// The pixel box around some segments.
pub fn bounds(segs: &[Seg]) -> IRect {
    let mut lo = (f32::INFINITY, f32::INFINITY);
    let mut hi = (f32::NEG_INFINITY, f32::NEG_INFINITY);
    for s in segs {
        lo = (lo.0.min(s.x0).min(s.x1), lo.1.min(s.y0).min(s.y1));
        hi = (hi.0.max(s.x0).max(s.x1), hi.1.max(s.y0).max(s.y1));
    }
    if segs.is_empty() {
        return IRect::EMPTY;
    }
    IRect::around(lo.0, lo.1, hi.0, hi.1)
}

/// Nonzero coverage of `segs` over `rect`, written to `out` (row-major, `rect.width()` wide).
/// `acc` is scratch space reused between calls.
pub fn coverage_nonzero(segs: &[Seg], rect: IRect, acc: &mut Vec<f32>, out: &mut Vec<f32>) {
    let (w, h) = (rect.width(), rect.height());
    let stride = w + 2;
    acc.clear();
    acc.resize(stride * h, 0.0);
    let (ox, oy) = (rect.x0 as f32, rect.y0 as f32);
    for s in segs {
        add_clipped(acc, stride, w, h, s.x0 - ox, s.y0 - oy, s.x1 - ox, s.y1 - oy);
    }
    out.clear();
    out.resize(w * h, 0.0);
    for y in 0..h {
        let mut sum = 0.0f32;
        let row = y * stride;
        for x in 0..w {
            if let Some(v) = acc.get(row + x) {
                sum += *v;
            }
            if let Some(o) = out.get_mut(y * w + x) {
                *o = sum.abs().min(1.0);
            }
        }
    }
}

/// Splits a segment at the buffer's left and right edges: the part left of the buffer still
/// changes the winding of everything to its right, so it becomes a vertical edge at x = 0; the
/// part right of it affects nothing visible and is dropped.
fn add_clipped(acc: &mut [f32], stride: usize, w: usize, h: usize, x0: f32, y0: f32, x1: f32, y1: f32) {
    let wf = w as f32;
    let mut ts = [0.0f32, 1.0, 1.0, 1.0];
    let mut n = 1;
    let dx = x1 - x0;
    if dx != 0.0 {
        for edge in [0.0, wf] {
            let t = (edge - x0) / dx;
            if t > 0.0 && t < 1.0 {
                ts[n] = t;
                n += 1;
            }
        }
    }
    ts[n] = 1.0;
    if n == 3 && ts[1] > ts[2] {
        ts.swap(1, 2);
    }
    for i in 0..n {
        let (ta, tb) = (ts[i], ts[i + 1]);
        let (xa, ya) = (x0 + dx * ta, y0 + (y1 - y0) * ta);
        let (xb, yb) = (x0 + dx * tb, y0 + (y1 - y0) * tb);
        let mid = 0.5 * (xa + xb);
        if mid < 0.0 {
            line(acc, stride, w, h, 0.0, ya, 0.0, yb);
        } else if mid <= wf {
            line(acc, stride, w, h, xa.max(0.0).min(wf), ya, xb.max(0.0).min(wf), yb);
        }
    }
}

#[inline(always)]
fn add(acc: &mut [f32], i: usize, v: f32) {
    if let Some(a) = acc.get_mut(i) {
        *a += v;
    }
}

/// font-rs's line: distributes the signed area of one segment over the cells it crosses.
fn line(acc: &mut [f32], stride: usize, w: usize, h: usize, x0: f32, y0: f32, x1: f32, y1: f32) {
    if y0 == y1 {
        return;
    }
    let (dir, ax, ay, bx, by) = if y0 < y1 { (1.0, x0, y0, x1, y1) } else { (-1.0, x1, y1, x0, y0) };
    let hf = h as f32;
    let wf = w as f32;
    let top = ay.max(0.0);
    let bottom = by.min(hf);
    if top >= bottom {
        return;
    }
    let dxdy = (bx - ax) / (by - ay);
    let mut x = ax + (top - ay) * dxdy;
    let ystart = top.floor() as usize;
    let yend = (bottom.ceil() as usize).min(h);
    for y in ystart..yend {
        let row = y * stride;
        let dy = ((y + 1) as f32).min(bottom) - (y as f32).max(top);
        let xnext = (x + dxdy * dy).max(0.0).min(wf);
        let xc = x.max(0.0).min(wf);
        let d = dy * dir;
        let (xa, xb) = if xc < xnext { (xc, xnext) } else { (xnext, xc) };
        let xa_floor = xa.floor();
        let xai = xa_floor as usize;
        let xb_ceil = xb.ceil();
        let xbi = xb_ceil as usize;
        if xbi <= xai + 1 {
            let xmf = 0.5 * (xc + xnext) - xa_floor;
            add(acc, row + xai, d - d * xmf);
            add(acc, row + xai + 1, d * xmf);
        } else {
            let s = 1.0 / (xb - xa);
            let xaf = xa - xa_floor;
            let a0 = 0.5 * s * (1.0 - xaf) * (1.0 - xaf);
            let xbf = xb - xb_ceil + 1.0;
            let am = 0.5 * s * xbf * xbf;
            add(acc, row + xai, d * a0);
            if xbi == xai + 2 {
                add(acc, row + xai + 1, d * (1.0 - a0 - am));
            } else {
                let a1 = s * (1.5 - xaf);
                add(acc, row + xai + 1, d * (a1 - a0));
                for xi in xai + 2..xbi - 1 {
                    add(acc, row + xi, d * s);
                }
                let a2 = a1 + (xbi - xai - 3) as f32 * s;
                add(acc, row + xbi - 1, d * (1.0 - a2 - am));
            }
            add(acc, row + xbi, d * am);
        }
        x = xnext;
    }
}

const SUBROWS: usize = 16;

/// Coverage by an explicit fill rule (even-odd or nonzero), 16 sub-scanlines per pixel row
/// with exact horizontal span coverage.
pub fn coverage_rule(segs: &[Seg], rect: IRect, even_odd: bool, out: &mut Vec<f32>) {
    let (w, h) = (rect.width(), rect.height());
    out.clear();
    out.resize(w * h, 0.0);
    let (ox, oy) = (rect.x0 as f32, rect.y0 as f32);
    let wf = w as f32;
    let weight = 1.0 / SUBROWS as f32;
    let mut hits: Vec<(f32, i32)> = Vec::new();
    for y in 0..h {
        for sub in 0..SUBROWS {
            let sy = oy + y as f32 + (sub as f32 + 0.5) * weight;
            hits.clear();
            for s in segs {
                let (lo, hi, dir) = if s.y0 < s.y1 { (s.y0, s.y1, 1) } else { (s.y1, s.y0, -1) };
                if sy >= lo && sy < hi {
                    let t = (sy - s.y0) / (s.y1 - s.y0);
                    hits.push((s.x0 + (s.x1 - s.x0) * t - ox, dir));
                }
            }
            hits.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
            let mut winding = 0;
            for i in 0..hits.len() {
                winding += hits[i].1;
                let inside = if even_odd { winding % 2 != 0 } else { winding != 0 };
                if inside {
                    if let Some(next) = hits.get(i + 1) {
                        span(out, y * w, w, hits[i].0.max(0.0).min(wf), next.0.max(0.0).min(wf), weight);
                    }
                }
            }
        }
    }
}

fn span(out: &mut [f32], row: usize, w: usize, a: f32, b: f32, weight: f32) {
    if !(b > a) {
        return;
    }
    let (ia, ib) = (a.floor() as usize, b.floor() as usize);
    if ia == ib {
        if let Some(o) = out.get_mut(row + ia.min(w.saturating_sub(1))) {
            *o += (b - a) * weight;
        }
        return;
    }
    if let Some(o) = out.get_mut(row + ia) {
        *o += ((ia + 1) as f32 - a) * weight;
    }
    for x in ia + 1..ib {
        if let Some(o) = out.get_mut(row + x) {
            *o += weight;
        }
    }
    if ib < w {
        if let Some(o) = out.get_mut(row + ib) {
            *o += (b - ib as f32) * weight;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn square(x: f32, y: f32, s: f32, ccw: bool) -> Vec<Verb> {
        if ccw {
            vec![Verb::Move(x, y), Verb::Line(x, y + s), Verb::Line(x + s, y + s), Verb::Line(x + s, y), Verb::Close]
        } else {
            vec![Verb::Move(x, y), Verb::Line(x + s, y), Verb::Line(x + s, y + s), Verb::Line(x, y + s), Verb::Close]
        }
    }

    fn area(cov: &[f32]) -> f32 {
        cov.iter().sum()
    }

    #[test]
    fn nonzero_square_area_is_exact() {
        let mut segs = Vec::new();
        flatten(&square(2.25, 3.5, 10.0, false), &Affine::IDENTITY, &mut segs);
        let rect = bounds(&segs);
        let (mut acc, mut cov) = (Vec::new(), Vec::new());
        coverage_nonzero(&segs, rect, &mut acc, &mut cov);
        assert!((area(&cov) - 100.0).abs() < 1e-3, "area {}", area(&cov));
    }

    #[test]
    fn clipped_on_the_left_keeps_winding() {
        let mut segs = Vec::new();
        flatten(&square(-20.0, 0.0, 30.0, false), &Affine::IDENTITY, &mut segs);
        let (mut acc, mut cov) = (Vec::new(), Vec::new());
        coverage_nonzero(&segs, IRect::new(0, 0, 20, 30), &mut acc, &mut cov);
        // x in [0, 10) is inside, x ≥ 10 outside.
        assert!((area(&cov) - 300.0).abs() < 1e-2, "area {}", area(&cov));
        assert!((cov[5] - 1.0).abs() < 1e-5 && cov[15] < 1e-5);
    }

    #[test]
    fn even_odd_hole() {
        let mut verbs = square(0.0, 0.0, 20.0, false);
        verbs.extend(square(5.0, 5.0, 10.0, false));
        let mut segs = Vec::new();
        flatten(&verbs, &Affine::IDENTITY, &mut segs);
        let mut cov = Vec::new();
        coverage_rule(&segs, IRect::new(0, 0, 20, 20), true, &mut cov);
        assert!((area(&cov) - 300.0).abs() < 0.5, "even-odd area {}", area(&cov));
        coverage_rule(&segs, IRect::new(0, 0, 20, 20), false, &mut cov);
        assert!((area(&cov) - 400.0).abs() < 0.5, "nonzero area {}", area(&cov));
    }

    #[test]
    fn circle_from_quads_has_the_right_area() {
        // A circle of radius 10 from 8 quads.
        let r = 10.0f32;
        let mut verbs = vec![Verb::Move(r, 0.0)];
        let k = (std::f32::consts::PI / 8.0).tan();
        for i in 0..8 {
            let a0 = i as f32 * std::f32::consts::PI / 4.0;
            let a1 = a0 + std::f32::consts::PI / 4.0;
            let am = 0.5 * (a0 + a1);
            let rc = r / (std::f32::consts::PI / 8.0).cos();
            let _ = k;
            verbs.push(Verb::Quad(rc * am.cos(), rc * am.sin(), r * a1.cos(), r * a1.sin()));
        }
        verbs.push(Verb::Close);
        let m = Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 20.0, f: 20.0 };
        let mut segs = Vec::new();
        flatten(&verbs, &m, &mut segs);
        let (mut acc, mut cov) = (Vec::new(), Vec::new());
        coverage_nonzero(&segs, bounds(&segs), &mut acc, &mut cov);
        let want = std::f32::consts::PI * r * r;
        assert!((area(&cov) - want).abs() / want < 0.015, "area {} want {want}", area(&cov));
    }
}
