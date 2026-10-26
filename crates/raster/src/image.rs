//! Images: QOI and raw YUV frames decoded, premultiplied mip chains, and bilinear sampling.

use crate::simd::F4;

/// One level of a mip chain: premultiplied RGBA8.
pub struct Level {
    pub w: usize,
    pub h: usize,
    pub data: Vec<u8>,
}

pub struct Image {
    pub levels: Vec<Level>,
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
    bytes.len() >= 4 && (&bytes[0..4] == b"i420" || &bytes[0..4] == b"nv12")
}

#[inline(always)]
fn clamp8(v: i32) -> u8 {
    v.clamp(0, 255) as u8
}

/// Decodes a raw 4:2:0 frame, what a video decoder gives: "i420" or "nv12", its width and height
/// (u32, big-endian), then its planes tightly packed (Y, then U and V, or interleaved UV). BT.709
/// limited range to opaque RGBA8 in 8.8 fixed point, chroma shared by each 2×2 block: the same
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
    if luma.len() < w * h + 2 * cw * ch {
        return Err("YUV frame data is truncated".into());
    }
    let (ys, chroma) = luma.split_at(w * h);
    let mut out = vec![0u8; w * h * 4];
    for y in 0..h {
        let row = (y / 2) * cw;
        for x in 0..w {
            let c = row + x / 2;
            let (u, v) = if nv12 { (chroma[2 * c], chroma[2 * c + 1]) } else { (chroma[c], chroma[cw * ch + c]) };
            let (d, e) = (u as i32 - 128, v as i32 - 128);
            let l = 298 * (ys[y * w + x] as i32 - 16) + 128;
            let i = (y * w + x) * 4;
            out[i] = clamp8((l + 459 * e) >> 8);
            out[i + 1] = clamp8((l - 55 * d - 136 * e) >> 8);
            out[i + 2] = clamp8((l + 541 * d) >> 8);
            out[i + 3] = 255;
        }
    }
    Ok((w, h, out))
}

impl Image {
    /// An image from a QOI file or a raw YUV frame (see `decode_yuv`).
    pub fn from_bytes(bytes: &[u8]) -> Result<Image, String> {
        if is_yuv(bytes) {
            // Opaque: nothing to premultiply.
            let (w, h, data) = decode_yuv(bytes)?;
            return Ok(Image::with_levels(w, h, data));
        }
        Image::from_qoi(bytes)
    }

    /// Premultiplies and builds the mip chain.
    pub fn from_qoi(bytes: &[u8]) -> Result<Image, String> {
        let (w, h, mut data) = decode_qoi(bytes)?;
        for p in data.chunks_exact_mut(4) {
            let a = p[3] as u32;
            for c in &mut p[0..3] {
                *c = ((*c as u32 * a + 127) / 255) as u8;
            }
        }
        Ok(Image::with_levels(w, h, data))
    }

    /// The mip chain of premultiplied RGBA8 pixels (2×2 box filter down to 1×1).
    fn with_levels(w: usize, h: usize, data: Vec<u8>) -> Image {
        let mut levels = vec![Level { w, h, data }];
        loop {
            let prev = match levels.last() {
                Some(l) if l.w > 1 || l.h > 1 => l,
                _ => break,
            };
            let (nw, nh) = ((prev.w / 2).max(1), (prev.h / 2).max(1));
            let mut next = vec![0u8; nw * nh * 4];
            for y in 0..nh {
                let (y0, y1) = ((2 * y).min(prev.h - 1), (2 * y + 1).min(prev.h - 1));
                for x in 0..nw {
                    let (x0, x1) = ((2 * x).min(prev.w - 1), (2 * x + 1).min(prev.w - 1));
                    for c in 0..4 {
                        let s = prev.data[(y0 * prev.w + x0) * 4 + c] as u32 + prev.data[(y0 * prev.w + x1) * 4 + c] as u32 + prev.data[(y1 * prev.w + x0) * 4 + c] as u32 + prev.data[(y1 * prev.w + x1) * 4 + c] as u32;
                        next[(y * nw + x) * 4 + c] = ((s + 2) / 4) as u8;
                    }
                }
            }
            levels.push(Level { w: nw, h: nh, data: next });
        }
        Image { levels }
    }

    pub fn width(&self) -> usize {
        self.levels.first().map_or(0, |l| l.w)
    }

    pub fn height(&self) -> usize {
        self.levels.first().map_or(0, |l| l.h)
    }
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
        assert_eq!(img.levels.len(), 3);
        assert_eq!(img.levels[2].w, 1);
        assert_eq!(img.levels[0].data[4], 10);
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
        assert_eq!(Image::from_bytes(&gray).unwrap().levels[0].data[4], 255);
        assert!(decode_yuv(&yuv(b"i420", 4, 4, &[0; 10])).is_err());
    }

    #[test]
    fn rejects_truncated_data() {
        let mut bytes = qoi(4, 4, &[255u8; 64]);
        bytes.truncate(30);
        assert!(Image::from_qoi(&bytes).is_err());
    }
}
