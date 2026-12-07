//! Images: QOI and raw YUV frames decoded, premultiplied mip chains, and bilinear sampling.

use crate::simd::F4;
use std::sync::OnceLock;

/// One level of a mip chain: premultiplied RGBA8.
pub struct Level {
    pub w: usize,
    pub h: usize,
    pub data: Vec<u8>,
}

/// An image and its mip chain: level 0 is the image, each next level half the size of the one
/// before (a 2×2 box filter) down to 1×1. A level is made the first time something samples it, so
/// a video frame drawn near its own size never pays for the rest of the chain.
pub struct Image {
    levels: Vec<OnceLock<Level>>,
}

const MAX_PIXELS: usize = 1 << 26;

/// Decodes a standard QOI file into straight-alpha RGBA8.
pub fn decode_qoi(bytes: &[u8]) -> Result<(usize, usize, Vec<u8>), String> {
    if bytes.len() < 22 || &bytes[0..4] != b"qoif" {
        return Err("image is not a QOI file".into());
    }
    let be = |i: usize| u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]) as usize;
    let (w, h) = (be(4), be(8));
    if w == 0 || h == 0 || w.saturating_mul(h) > MAX_PIXELS {
        return Err(format!("QOI image has unsupported size {w}x{h}"));
    }
    let total = w * h;
    let mut out = vec![0u8; total * 4];
    let mut index = [[0u8; 4]; 64];
    let mut px = [0u8, 0, 0, 255];
    let mut pos = 14;
    let end = bytes.len() - 8;
    let mut run = 0usize;
    let mut i = 0;
    while i < total {
        if run > 0 {
            run -= 1;
        } else {
            if pos >= end {
                return Err("QOI data ends early".into());
            }
            let b = bytes[pos];
            pos += 1;
            match b {
                0xFE => {
                    if pos + 3 > end {
                        return Err("QOI data ends early".into());
                    }
                    px[0] = bytes[pos];
                    px[1] = bytes[pos + 1];
                    px[2] = bytes[pos + 2];
                    pos += 3;
                }
                0xFF => {
                    if pos + 4 > end {
                        return Err("QOI data ends early".into());
                    }
                    px.copy_from_slice(&bytes[pos..pos + 4]);
                    pos += 4;
                }
                _ => match b >> 6 {
                    0 => px = index[(b & 63) as usize],
                    1 => {
                        px[0] = px[0].wrapping_add(((b >> 4) & 3).wrapping_sub(2));
                        px[1] = px[1].wrapping_add(((b >> 2) & 3).wrapping_sub(2));
                        px[2] = px[2].wrapping_add((b & 3).wrapping_sub(2));
                    }
                    2 => {
                        if pos >= end {
                            return Err("QOI data ends early".into());
                        }
                        let b2 = bytes[pos];
                        pos += 1;
                        let dg = (b & 63).wrapping_sub(32);
                        px[0] = px[0].wrapping_add(dg.wrapping_add((b2 >> 4).wrapping_sub(8)));
                        px[1] = px[1].wrapping_add(dg);
                        px[2] = px[2].wrapping_add(dg.wrapping_add((b2 & 15).wrapping_sub(8)));
                    }
                    _ => run = (b & 63) as usize,
                },
            }
            let h = (px[0] as usize * 3 + px[1] as usize * 5 + px[2] as usize * 7 + px[3] as usize * 11) % 64;
            index[h] = px;
        }
        out[i * 4..i * 4 + 4].copy_from_slice(&px);
        i += 1;
    }
    Ok((w, h, out))
}

/// Whether `bytes` is a raw YUV frame (see `decode_yuv`).
pub fn is_yuv(bytes: &[u8]) -> bool {
    bytes.len() >= 4 && (&bytes[0..4] == b"i420" || &bytes[0..4] == b"nv12" || &bytes[0..4] == b"i42a")
}

#[inline(always)]
fn clamp8(v: i32) -> u8 {
    v.clamp(0, 255) as u8
}

/// Decodes a raw 4:2:0 frame, what a video decoder gives: "i420" or "nv12", its width and height
/// (u32, big-endian), then its planes tightly packed (Y, then U and V, or interleaved UV). BT.709
/// limited range to RGBA8 ("i42a" appends a full-resolution straight alpha plane) in 8.8 fixed point, chroma shared by each 2×2 block: the same
/// arithmetic as the engine's yuvToRgba, so a frame gives the same pixels on every host.
pub fn decode_yuv(bytes: &[u8]) -> Result<(usize, usize, Vec<u8>), String> {
    if !is_yuv(bytes) || bytes.len() < 12 {
        return Err("image is not a YUV frame".into());
    }
    let nv12 = &bytes[0..4] == b"nv12";
    let be = |i: usize| u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]) as usize;
    let (w, h) = (be(4), be(8));
    if w == 0 || h == 0 || w.saturating_mul(h) > MAX_PIXELS {
        return Err(format!("YUV frame size {w}×{h} is out of range"));
    }
    let (cw, ch) = (w.div_ceil(2), h.div_ceil(2));
    let luma = &bytes[12..];
    let color_bytes = w * h + 2 * cw * ch;
    let has_alpha = &bytes[..4] == b"i42a";
    if luma.len() < color_bytes + if has_alpha { w * h } else { 0 } {
        return Err("YUV frame data is truncated".into());
    }
    let (ys, chroma) = luma.split_at(w * h);
    let mut out = vec![0u8; w * h * 4];
    // What each chroma sample adds to red, green and blue (with the rounding), spread over the
    // pixels it covers: worked out once per chroma row for its two luma rows, so the per-pixel loop
    // is the same arithmetic on every lane (and vectorizes).
    let (mut red, mut green, mut blue) = (vec![0i32; 2 * cw], vec![0i32; 2 * cw], vec![0i32; 2 * cw]);
    for cy in 0..ch {
        for cx in 0..cw {
            let c = cy * cw + cx;
            let (u, v) = if nv12 { (chroma[2 * c], chroma[2 * c + 1]) } else { (chroma[c], chroma[cw * ch + c]) };
            let (d, e) = (u as i32 - 128, v as i32 - 128);
            let terms = [(459 * e + 128), (128 - 55 * d - 136 * e), (541 * d + 128)];
            for k in [2 * cx, 2 * cx + 1] {
                (red[k], green[k], blue[k]) = (terms[0], terms[1], terms[2]);
            }
        }
        for y in 2 * cy..(2 * cy + 2).min(h) {
            let row = &ys[y * w..(y + 1) * w];
            let px = &mut out[y * w * 4..(y + 1) * w * 4];
            for ((((p, &l), &r), &g), &b) in px.chunks_exact_mut(4).zip(row).zip(&red).zip(&green).zip(&blue) {
                let l = 298 * (l as i32 - 16);
                p.copy_from_slice(&[clamp8((l + r) >> 8), clamp8((l + g) >> 8), clamp8((l + b) >> 8), 255]);
            }
        }
    }
    if has_alpha {
        for (pixel, &alpha) in out.chunks_exact_mut(4).zip(&luma[color_bytes..]) {
            pixel[3] = alpha;
        }
    }
    Ok((w, h, out))
}

impl Image {
    /// An image from a QOI file or a raw YUV frame (see `decode_yuv`).
    pub fn from_bytes(bytes: &[u8]) -> Result<Image, String> {
        if is_yuv(bytes) {
            let (w, h, mut data) = decode_yuv(bytes)?;
            if &bytes[..4] == b"i42a" {
                Self::premultiply(&mut data);
            }
            return Ok(Image::with_levels(w, h, data));
        }
        Image::from_qoi(bytes)
    }

    /// Premultiplies and builds the mip chain.
    pub fn from_qoi(bytes: &[u8]) -> Result<Image, String> {
        let (w, h, mut data) = decode_qoi(bytes)?;
        Self::premultiply(&mut data);
        Ok(Image::with_levels(w, h, data))
    }

    fn premultiply(data: &mut [u8]) {
        for p in data.chunks_exact_mut(4) {
            let a = u16::from(p[3]);
            for c in &mut p[0..3] {
                *c = u8::try_from((u16::from(*c) * a + 127) / 255).unwrap_or(255);
            }
        }
    }

    /// An image of premultiplied RGBA8 pixels, its smaller levels still to be made.
    fn with_levels(w: usize, h: usize, data: Vec<u8>) -> Image {
        let mut count = 1;
        let (mut lw, mut lh) = (w, h);
        while lw > 1 || lh > 1 {
            (lw, lh) = ((lw / 2).max(1), (lh / 2).max(1));
            count += 1;
        }
        let levels: Vec<OnceLock<Level>> = (0..count).map(|_| OnceLock::new()).collect();
        if let Some(first) = levels.first() {
            let _ = first.set(Level { w, h, data });
        }
        Image { levels }
    }

    /// Levels in the chain, made or not.
    pub fn level_count(&self) -> usize {
        self.levels.len()
    }

    /// Level `k` of the chain, made from level `k - 1` (and so on up) the first time it is asked for.
    pub fn level(&self, k: usize) -> Option<&Level> {
        let cell = self.levels.get(k)?;
        if let Some(level) = cell.get() {
            return Some(level);
        }
        let above = self.level(k.checked_sub(1)?)?;
        Some(cell.get_or_init(|| half(above)))
    }

    pub fn width(&self) -> usize {
        self.level(0).map_or(0, |l| l.w)
    }

    pub fn height(&self) -> usize {
        self.level(0).map_or(0, |l| l.h)
    }
}

/// The next level down: each pixel the rounded mean of a 2×2 block of `above` (a last odd row or
/// column is left out; a level one pixel across or down repeats it). Each pair of rows is added
/// first, so both loops are the same arithmetic on every lane.
fn half(above: &Level) -> Level {
    let (w, h) = ((above.w / 2).max(1), (above.h / 2).max(1));
    let row = above.w * 4;
    let mut data = vec![0u8; w * h * 4];
    let mut sums = vec![0u16; row];
    for (y, out) in data.chunks_exact_mut(w * 4).enumerate() {
        let (y0, y1) = ((2 * y).min(above.h - 1), (2 * y + 1).min(above.h - 1));
        let (a, b) = (&above.data[y0 * row..y0 * row + row], &above.data[y1 * row..y1 * row + row]);
        for (s, (&p, &q)) in sums.iter_mut().zip(a.iter().zip(b)) {
            *s = p as u16 + q as u16;
        }
        if above.w == 1 {
            for c in 0..4 {
                out[c] = ((2 * sums[c] + 2) >> 2) as u8;
            }
            continue;
        }
        for (o, s) in out.chunks_exact_mut(4).zip(sums.chunks_exact(8)) {
            for c in 0..4 {
                o[c] = ((s[c] + s[c + 4] + 2) >> 2) as u8;
            }
        }
    }
    Level { w, h, data }
}

impl Level {
    #[inline(always)]
    fn texel(&self, x: i32, y: i32) -> [f32; 4] {
        let x = x.max(0).min(self.w as i32 - 1) as usize;
        let y = y.max(0).min(self.h as i32 - 1) as usize;
        let i = (y * self.w + x) * 4;
        match self.data.get(i..i + 4) {
            Some(p) => [p[0] as f32, p[1] as f32, p[2] as f32, p[3] as f32],
            None => [0.0; 4],
        }
    }

    /// Bilinear sample at a continuous position in this level's pixels (centers at +0.5),
    /// keeping inside `[lo, hi]` so a cropped source never bleeds in its neighbours.
    #[inline(always)]
    pub fn sample(&self, u: f32, v: f32, lo: (f32, f32), hi: (f32, f32)) -> [f32; 4] {
        let keep = |t: f32, lo: f32, hi: f32| if hi - lo > 1.0 { t.max(lo + 0.5).min(hi - 0.5) } else { 0.5 * (lo + hi) };
        let fx = keep(u, lo.0, hi.0) - 0.5;
        let fy = keep(v, lo.1, hi.1) - 0.5;
        let (ix, iy) = (floor(fx), floor(fy));
        let (tx, ty) = (fx - ix as f32, fy - iy as f32);
        let k = 1.0 / 255.0;
        // Common case: the 2×2 block is inside the level; two slices, no per-texel clamping.
        if ix >= 0 && iy >= 0 && (ix as usize) + 1 < self.w && (iy as usize) + 1 < self.h {
            let i0 = ((iy as usize) * self.w + ix as usize) * 4;
            let i1 = i0 + self.w * 4;
            if let (Some(a), Some(b)) = (self.data.get(i0..i0 + 8), self.data.get(i1..i1 + 8)) {
                let top = F4::from_rgba8(a).lerp(F4::from_rgba8(&a[4..]), tx);
                let bot = F4::from_rgba8(b).lerp(F4::from_rgba8(&b[4..]), tx);
                return top.lerp(bot, ty).scale(k).lanes();
            }
        }
        let p00 = self.texel(ix, iy);
        let p10 = self.texel(ix + 1, iy);
        let p01 = self.texel(ix, iy + 1);
        let p11 = self.texel(ix + 1, iy + 1);
        let mut out = [0.0; 4];
        for c in 0..4 {
            let top = p00[c] + (p10[c] - p00[c]) * tx;
            let bot = p01[c] + (p11[c] - p01[c]) * tx;
            out[c] = (top + (bot - top) * ty) * k;
        }
        out
    }
}

/// `floor` without a libm call: truncation, corrected for negative non-integers.
#[inline(always)]
pub fn floor(v: f32) -> i32 {
    let t = v as i32;
    if v < 0.0 && t as f32 != v {
        t - 1
    } else {
        t
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The smallest valid QOI encoder: every pixel as QOI_OP_RGBA.
    pub fn qoi(w: u32, h: u32, px: &[u8]) -> Vec<u8> {
        let mut out = b"qoif".to_vec();
        out.extend_from_slice(&w.to_be_bytes());
        out.extend_from_slice(&h.to_be_bytes());
        out.extend_from_slice(&[4, 0]);
        for p in px.chunks_exact(4) {
            out.push(0xFF);
            out.extend_from_slice(p);
        }
        out.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 1]);
        out
    }

    #[test]
    fn decodes_and_builds_mips() {
        let px: Vec<u8> = (0..16).flat_map(|i| [i as u8 * 10, 0, 0, 255]).collect();
        let img = Image::from_qoi(&qoi(4, 4, &px)).unwrap();
        assert_eq!(img.level_count(), 3);
        assert_eq!(img.level(2).unwrap().w, 1);
        assert_eq!(img.level(0).unwrap().data[4], 10);
    }

    fn yuv(tag: &[u8; 4], w: u32, h: u32, planes: &[u8]) -> Vec<u8> {
        let mut out = tag.to_vec();
        out.extend_from_slice(&w.to_be_bytes());
        out.extend_from_slice(&h.to_be_bytes());
        out.extend_from_slice(planes);
        out
    }

    #[test]
    fn decodes_yuv_frames_in_both_layouts() {
        // 2×2: black, white, and BT.709 red in the chroma; one chroma sample for the block.
        let i420 = yuv(b"i420", 2, 2, &[16, 235, 16, 235, 102, 240]);
        let nv12 = yuv(b"nv12", 2, 2, &[16, 235, 16, 235, 102, 240]);
        let (_, _, a) = decode_yuv(&i420).unwrap();
        let (_, _, b) = decode_yuv(&nv12).unwrap();
        assert_eq!(a, b);
        assert_eq!(&a[0..4], &[201, 0, 0, 255]); // Y 16 with red chroma: dark red, clipped
        let gray = yuv(b"i420", 2, 2, &[16, 235, 126, 126, 128, 128]);
        let (_, _, g) = decode_yuv(&gray).unwrap();
        assert_eq!(&g[0..8], &[0, 0, 0, 255, 255, 255, 255, 255]);
        assert_eq!(Image::from_bytes(&gray).unwrap().level(0).unwrap().data[4], 255);
        assert!(decode_yuv(&yuv(b"i420", 4, 4, &[0; 10])).is_err());
    }

    #[test]
    fn alpha_is_premultiplied_before_filtering() {
        let bytes = yuv(b"i42a", 2, 2, &[235, 235, 235, 235, 128, 128, 0, 64, 128, 255]);
        let image = Image::from_bytes(&bytes).unwrap();
        assert_eq!(image.level(0).unwrap().data, [0, 0, 0, 0, 64, 64, 64, 64, 128, 128, 128, 128, 255, 255, 255, 255]);
        assert_eq!(image.level(1).unwrap().data, [112; 4]);
        assert!(Image::from_bytes(&bytes[..bytes.len() - 1]).is_err());
    }

    /// Pixels that change every which way: a hash of the position.
    fn noise(n: usize, seed: u32) -> Vec<u8> {
        (0..n as u32).map(|i| (i.wrapping_mul(2654435761).wrapping_add(seed) >> 13) as u8).collect()
    }

    #[test]
    fn levels_are_the_box_filter_of_the_level_above_at_every_size() {
        for (w, h) in [(1, 1), (1, 7), (6, 1), (5, 3), (64, 33), (127, 64)] {
            let mut px = noise(w * h * 4, 7);
            for p in px.chunks_exact_mut(4) {
                p[3] = 255;
            }
            let img = Image::with_levels(w, h, px);
            for k in 1..img.level_count() {
                let (above, level) = (img.level(k - 1).unwrap(), img.level(k).unwrap());
                assert_eq!((level.w, level.h), ((above.w / 2).max(1), (above.h / 2).max(1)));
                for y in 0..level.h {
                    for x in 0..level.w {
                        let (y0, y1) = ((2 * y).min(above.h - 1), (2 * y + 1).min(above.h - 1));
                        let (x0, x1) = ((2 * x).min(above.w - 1), (2 * x + 1).min(above.w - 1));
                        for c in 0..4 {
                            let at = |x: usize, y: usize| above.data[(y * above.w + x) * 4 + c] as u32;
                            let mean = ((at(x0, y0) + at(x1, y0) + at(x0, y1) + at(x1, y1) + 2) / 4) as u8;
                            assert_eq!(level.data[(y * level.w + x) * 4 + c], mean, "{w}×{h} level {k} at {x},{y}");
                        }
                    }
                }
            }
            assert_eq!(img.level(img.level_count() - 1).map(|l| (l.w, l.h)), Some((1, 1)));
            assert!(img.level(img.level_count()).is_none());
        }
    }

    #[test]
    fn yuv_conversion_is_the_formula_at_every_pixel_of_odd_sizes() {
        for (w, h) in [(1, 1), (3, 5), (17, 9), (64, 36)] {
            let (cw, ch) = ((w + 1) / 2, (h + 1) / 2);
            let planes = noise(w * h + 2 * cw * ch, 11);
            let (_, _, out) = decode_yuv(&yuv(b"i420", w as u32, h as u32, &planes)).unwrap();
            for y in 0..h {
                for x in 0..w {
                    let c = (y / 2) * cw + x / 2;
                    let (d, e) = (planes[w * h + c] as i32 - 128, planes[w * h + cw * ch + c] as i32 - 128);
                    let l = 298 * (planes[y * w + x] as i32 - 16) + 128;
                    let want = [clamp8((l + 459 * e) >> 8), clamp8((l - 55 * d - 136 * e) >> 8), clamp8((l + 541 * d) >> 8), 255];
                    assert_eq!(&out[(y * w + x) * 4..(y * w + x) * 4 + 4], &want, "{w}×{h} at {x},{y}");
                }
            }
        }
    }

    #[test]
    fn rejects_truncated_data() {
        let mut bytes = qoi(4, 4, &[255u8; 64]);
        bytes.truncate(30);
        assert!(Image::from_qoi(&bytes).is_err());
    }
}
