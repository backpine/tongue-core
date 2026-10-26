//! Turning the float frame into bytes: dithered RGBA8, BT.709 I420 for the video encoder, and
//! PNG (with our own deflate).

use crate::math::minf;
use crate::surface::Surface;

/// 8×8 Bayer matrix: ordered-dither thresholds so smooth gradients quantize without bands.
const BAYER: [u8; 64] = [
    0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
];

/// The 64 dither thresholds as fractions in (0, 1).
fn thresholds() -> [f32; 64] {
    let mut t = [0.0f32; 64];
    for (o, b) in t.iter_mut().zip(BAYER) {
        *o = (b as f32 + 0.5) / 64.0;
    }
    t
}

/// Straight (unpremultiplied) color of a pixel; opaque pixels skip the division.
#[inline(always)]
fn straight(p: &[f32]) -> [f32; 4] {
    if p.len() < 4 {
        return [0.0; 4];
    }
    let a = p[3];
    if a >= 1.0 {
        return [minf(p[0], 1.0), minf(p[1], 1.0), minf(p[2], 1.0), 1.0];
    }
    if a <= 1e-6 {
        return [0.0; 4];
    }
    let k = 1.0 / a;
    [minf(p[0] * k, 1.0), minf(p[1] * k, 1.0), minf(p[2] * k, 1.0), a]
}

/// The 8 thresholds of dither row `y`.
fn row_thresholds(t: &[f32; 64], y: usize) -> [f32; 8] {
    let mut r = [0.0; 8];
    r.copy_from_slice(&t[(y & 7) * 8..(y & 7) * 8 + 8]);
    r
}

/// 8-bit channel with dither: truncate (a floor wherever the result is kept, as clamping takes
/// care of negatives), then clamp as an integer, which is cheap everywhere.
#[inline(always)]
fn q8(v: f32, t: f32) -> u8 {
    ((v * 255.0 + t) as i32).clamp(0, 255) as u8
}

#[inline(always)]
fn rgba_px(p: &[f32], th: f32, o: &mut [u8]) {
    let c = straight(p);
    o[0] = q8(c[0], th);
    o[1] = q8(c[1], th);
    o[2] = q8(c[2], th);
    o[3] = q8(c[3], 0.5);
}

/// Four opaque pixels at once; `None` (leave it to the scalar path) if any is not opaque.
/// Same operations in the same order as the scalar path, so the bytes are identical.
#[cfg(target_arch = "wasm32")]
#[inline(always)]
fn rgba_x4(p: &[f32], tr: &[f32; 8], x: usize, o: &mut [u8]) -> bool {
    use core::arch::wasm32::*;
    if p.len() < 16 || o.len() < 16 || !(p[3] >= 1.0 && p[7] >= 1.0 && p[11] >= 1.0 && p[15] >= 1.0) {
        return false;
    }
    let one = f32x4_splat(1.0);
    let k255 = f32x4_splat(255.0);
    let (lo, hi) = (i32x4_splat(0), i32x4_splat(255));
    let mut q = [i32x4_splat(0); 4];
    for (i, qi) in q.iter_mut().enumerate() {
        // SAFETY: p has 16 floats (checked above); unaligned loads are allowed.
        let v = unsafe { v128_load(p[i * 4..].as_ptr().cast::<v128>()) };
        let th = tr[(x + i) & 7];
        let c = f32x4_pmin(v, one);
        let f = f32x4_add(f32x4_mul(c, k255), f32x4(th, th, th, 0.5));
        *qi = i32x4_min(i32x4_max(i32x4_trunc_sat_f32x4(f), lo), hi);
    }
    let bytes = u8x16_narrow_i16x8(i16x8_narrow_i32x4(q[0], q[1]), i16x8_narrow_i32x4(q[2], q[3]));
    // SAFETY: o has 16 bytes (checked above).
    unsafe { v128_store(o.as_mut_ptr().cast::<v128>(), bytes) };
    true
}

/// `rgba_x4` with SSE4.1 (x86-64-v2 and up): the same operations as the simd128 version.
#[cfg(all(target_arch = "x86_64", target_feature = "sse4.1"))]
#[inline(always)]
fn rgba_x4(p: &[f32], tr: &[f32; 8], x: usize, o: &mut [u8]) -> bool {
    use core::arch::x86_64::*;
    if p.len() < 16 || o.len() < 16 || !(p[3] >= 1.0 && p[7] >= 1.0 && p[11] >= 1.0 && p[15] >= 1.0) {
        return false;
    }
    // SAFETY: SSE4.1 is enabled for this build (cfg above); p has 16 floats and o 16 bytes.
    unsafe {
        let one = _mm_set1_ps(1.0);
        let k255 = _mm_set1_ps(255.0);
        let (lo, hi) = (_mm_set1_epi32(0), _mm_set1_epi32(255));
        let mut q = [_mm_setzero_si128(); 4];
        for (i, qi) in q.iter_mut().enumerate() {
            let v = _mm_loadu_ps(p[i * 4..].as_ptr());
            let th = tr[(x + i) & 7];
            // simd128 pmin(v, 1) is `1 < v ? 1 : v`, which is SSE min(1, v).
            let c = _mm_min_ps(one, v);
            let f = _mm_add_ps(_mm_mul_ps(c, k255), _mm_setr_ps(th, th, th, 0.5));
            *qi = _mm_min_epi32(_mm_max_epi32(_mm_cvttps_epi32(f), lo), hi);
        }
        let bytes = _mm_packus_epi16(_mm_packs_epi32(q[0], q[1]), _mm_packs_epi32(q[2], q[3]));
        _mm_storeu_si128(o.as_mut_ptr().cast::<__m128i>(), bytes);
    }
    true
}

pub fn rgba8(s: &Surface, out: &mut Vec<u8>) {
    let (w, h) = (s.rect.width(), s.rect.height());
    out.clear();
    out.resize(w * h * 4, 0);
    rgba8_into(s, out);
}

/// `rgba8` into a caller's buffer of exactly width·height·4 bytes; false if it is not that size.
pub fn rgba8_into(s: &Surface, out: &mut [u8]) -> bool {
    let (w, h) = (s.rect.width(), s.rect.height());
    if out.len() != w * h * 4 {
        return false;
    }
    if w == 0 {
        return true;
    }
    let t = thresholds();
    for (y, (src, dst)) in s.px.chunks_exact(w * 4).zip(out.chunks_exact_mut(w * 4)).take(h).enumerate() {
        let tr = row_thresholds(&t, y);
        for (g, (p4, o4)) in src.chunks_exact(16).zip(dst.chunks_exact_mut(16)).enumerate() {
            #[cfg(any(target_arch = "wasm32", all(target_arch = "x86_64", target_feature = "sse4.1")))]
            if rgba_x4(p4, &tr, g * 4, o4) {
                continue;
            }
            for (i, (p, o)) in p4.chunks_exact(4).zip(o4.chunks_exact_mut(4)).enumerate() {
                rgba_px(p, tr[(g * 4 + i) & 7], o);
            }
        }
        let done = (w / 4) * 4;
        for x in done..w {
            rgba_px(&src[x * 4..x * 4 + 4], tr[x & 7], &mut dst[x * 4..x * 4 + 4]);
        }
    }
    true
}

#[inline(always)]
fn luma(c: &[f32; 4]) -> f32 {
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

#[inline(always)]
fn y8(l: f32, th: f32) -> u8 {
    ((16.0 + 219.0 * l + th) as i32).clamp(16, 235) as u8
}

#[inline(always)]
fn c8(v: f32) -> u8 {
    ((v + 0.5) as i32).clamp(16, 240) as u8
}

/// One 2×2 block: four luma samples and one chroma pair.
#[inline(always)]
fn yuv_block(p0: &[f32], p1: &[f32], t0: &[f32; 8], t1: &[f32; 8], x: usize, o0: &mut [u8], o1: &mut [u8]) -> (u8, u8) {
    let a = straight(&p0[0..4]);
    let b = straight(&p0[4..8]);
    let c = straight(&p1[0..4]);
    let d = straight(&p1[4..8]);
    o0[0] = y8(luma(&a), t0[x & 7]);
    o0[1] = y8(luma(&b), t0[(x + 1) & 7]);
    o1[0] = y8(luma(&c), t1[x & 7]);
    o1[1] = y8(luma(&d), t1[(x + 1) & 7]);
    let avg = [(a[0] + b[0] + c[0] + d[0]) * 0.25, (a[1] + b[1] + c[1] + d[1]) * 0.25, (a[2] + b[2] + c[2] + d[2]) * 0.25, 1.0];
    let l = luma(&avg);
    (c8(128.0 + 224.0 * (avg[2] - l) / 1.8556), c8(128.0 + 224.0 * (avg[0] - l) / 1.5748))
}

/// Two 2×2 blocks (4 columns of a row pair) of opaque pixels at once, transposed so each vector
/// holds one channel of four pixels. Same operations in the same order as `yuv_block`. `x` is a
/// multiple of 4, so its four dither thresholds sit side by side in the row's table and load as
/// one vector. (Gathering them lane by lane is also what JavaScriptCore's baseline wasm JIT gets
/// wrong: Bun and Safari drew different luma for the same frame.)
#[cfg(target_arch = "wasm32")]
#[inline(always)]
#[allow(clippy::too_many_arguments)]
fn yuv_x4(p0: &[f32], p1: &[f32], t0: &[f32; 8], t1: &[f32; 8], x: usize, o0: &mut [u8], o1: &mut [u8], u: &mut [u8], v: &mut [u8]) -> bool {
    use core::arch::wasm32::*;
    if x % 4 != 0 || p0.len() < 16 || p1.len() < 16 || o0.len() < 4 || o1.len() < 4 || u.len() < 2 || v.len() < 2 {
        return false;
    }
    if !(p0[3] >= 1.0 && p0[7] >= 1.0 && p0[11] >= 1.0 && p0[15] >= 1.0 && p1[3] >= 1.0 && p1[7] >= 1.0 && p1[11] >= 1.0 && p1[15] >= 1.0) {
        return false;
    }
    let one = f32x4_splat(1.0);
    // SAFETY: both rows have 16 floats (checked above); unaligned loads are allowed.
    let load = |p: &[f32], i: usize| f32x4_pmin(unsafe { v128_load(p[i * 4..].as_ptr().cast::<v128>()) }, one);
    let channels = |p: &[f32]| {
        let (a, b, c, d) = (load(p, 0), load(p, 1), load(p, 2), load(p, 3));
        let t0 = i32x4_shuffle::<0, 4, 1, 5>(a, b);
        let t1 = i32x4_shuffle::<0, 4, 1, 5>(c, d);
        let t2 = i32x4_shuffle::<2, 6, 3, 7>(a, b);
        let t3 = i32x4_shuffle::<2, 6, 3, 7>(c, d);
        (i32x4_shuffle::<0, 1, 4, 5>(t0, t1), i32x4_shuffle::<2, 3, 6, 7>(t0, t1), i32x4_shuffle::<0, 1, 4, 5>(t2, t3))
    };
    let luma4 = |r: v128, g: v128, b: v128| f32x4_add(f32x4_add(f32x4_mul(r, f32x4_splat(0.2126)), f32x4_mul(g, f32x4_splat(0.7152))), f32x4_mul(b, f32x4_splat(0.0722)));
    let ys = |l: v128, t: &[f32; 8]| {
        // SAFETY: `x & 4` is 0 or 4, so four floats follow it in the eight; unaligned loads are allowed.
        let th = unsafe { v128_load(t[x & 4..].as_ptr().cast::<v128>()) };
        let f = f32x4_add(f32x4_add(f32x4_splat(16.0), f32x4_mul(f32x4_splat(219.0), l)), th);
        let q = i32x4_min(i32x4_max(i32x4_trunc_sat_f32x4(f), i32x4_splat(16)), i32x4_splat(235));
        u32x4_extract_lane::<0>(u8x16_narrow_i16x8(i16x8_narrow_i32x4(q, q), i16x8_narrow_i32x4(q, q))).to_le_bytes()
    };
    let (r0, g0, b0) = channels(p0);
    let (r1, g1, b1) = channels(p1);
    o0[..4].copy_from_slice(&ys(luma4(r0, g0, b0), t0));
    o1[..4].copy_from_slice(&ys(luma4(r1, g1, b1), t1));
    // Block sums in lanes 0 and 2, added in the scalar order ((a + b) + c) + d.
    let sum = |top: v128, bot: v128| {
        let s = f32x4_add(top, i32x4_shuffle::<1, 0, 3, 2>(top, top));
        let s = f32x4_add(s, bot);
        f32x4_mul(f32x4_add(s, i32x4_shuffle::<1, 0, 3, 2>(bot, bot)), f32x4_splat(0.25))
    };
    let (ar, ag, ab) = (sum(r0, r1), sum(g0, g1), sum(b0, b1));
    let l = luma4(ar, ag, ab);
    let chroma = |c: v128, k: f32| {
        let f = f32x4_add(f32x4_add(f32x4_splat(128.0), f32x4_div(f32x4_mul(f32x4_splat(224.0), f32x4_sub(c, l)), f32x4_splat(k))), f32x4_splat(0.5));
        i32x4_min(i32x4_max(i32x4_trunc_sat_f32x4(f), i32x4_splat(16)), i32x4_splat(240))
    };
    let cb = chroma(ab, 1.8556);
    let cr = chroma(ar, 1.5748);
    u[0] = i32x4_extract_lane::<0>(cb) as u8;
    u[1] = i32x4_extract_lane::<2>(cb) as u8;
    v[0] = i32x4_extract_lane::<0>(cr) as u8;
    v[1] = i32x4_extract_lane::<2>(cr) as u8;
    true
}

/// `yuv_x4` with SSE4.1: the same operations, in the same order, as the simd128 version (`x` a
/// multiple of 4 here too).
#[cfg(all(target_arch = "x86_64", target_feature = "sse4.1"))]
#[inline(always)]
#[allow(clippy::too_many_arguments)]
fn yuv_x4(p0: &[f32], p1: &[f32], t0: &[f32; 8], t1: &[f32; 8], x: usize, o0: &mut [u8], o1: &mut [u8], u: &mut [u8], v: &mut [u8]) -> bool {
    use core::arch::x86_64::*;
    if x % 4 != 0 || p0.len() < 16 || p1.len() < 16 || o0.len() < 4 || o1.len() < 4 || u.len() < 2 || v.len() < 2 {
        return false;
    }
    if !(p0[3] >= 1.0 && p0[7] >= 1.0 && p0[11] >= 1.0 && p0[15] >= 1.0 && p1[3] >= 1.0 && p1[7] >= 1.0 && p1[11] >= 1.0 && p1[15] >= 1.0) {
        return false;
    }
    // SAFETY: SSE4.1 is enabled for this build; both rows have 16 floats (checked above).
    unsafe {
        let one = _mm_set1_ps(1.0);
        let load = |p: &[f32], i: usize| _mm_min_ps(one, _mm_loadu_ps(p[i * 4..].as_ptr()));
        // Transpose four RGBA pixels into R, G and B vectors (the simd128 shuffles, as SSE ops).
        let channels = |p: &[f32]| {
            let (a, b, c, d) = (load(p, 0), load(p, 1), load(p, 2), load(p, 3));
            let t0 = _mm_unpacklo_ps(a, b);
            let t1 = _mm_unpacklo_ps(c, d);
            let t2 = _mm_unpackhi_ps(a, b);
            let t3 = _mm_unpackhi_ps(c, d);
            (_mm_movelh_ps(t0, t1), _mm_movehl_ps(t1, t0), _mm_movelh_ps(t2, t3))
        };
        let luma4 = |r: __m128, g: __m128, b: __m128| _mm_add_ps(_mm_add_ps(_mm_mul_ps(r, _mm_set1_ps(0.2126)), _mm_mul_ps(g, _mm_set1_ps(0.7152))), _mm_mul_ps(b, _mm_set1_ps(0.0722)));
        let ys = |l: __m128, t: &[f32; 8]| {
            let th = _mm_loadu_ps(t[x & 4..].as_ptr());
            let f = _mm_add_ps(_mm_add_ps(_mm_set1_ps(16.0), _mm_mul_ps(_mm_set1_ps(219.0), l)), th);
            let q = _mm_min_epi32(_mm_max_epi32(_mm_cvttps_epi32(f), _mm_set1_epi32(16)), _mm_set1_epi32(235));
            let packed = _mm_packus_epi16(_mm_packs_epi32(q, q), _mm_packs_epi32(q, q));
            (_mm_cvtsi128_si32(packed) as u32).to_le_bytes()
        };
        let (r0, g0, b0) = channels(p0);
        let (r1, g1, b1) = channels(p1);
        o0[..4].copy_from_slice(&ys(luma4(r0, g0, b0), t0));
        o1[..4].copy_from_slice(&ys(luma4(r1, g1, b1), t1));
        // Block sums in lanes 0 and 2, added in the scalar order ((a + b) + c) + d.
        let sum = |top: __m128, bot: __m128| {
            let s = _mm_add_ps(top, _mm_shuffle_ps::<0xB1>(top, top));
            let s = _mm_add_ps(s, bot);
            _mm_mul_ps(_mm_add_ps(s, _mm_shuffle_ps::<0xB1>(bot, bot)), _mm_set1_ps(0.25))
        };
        let (ar, ag, ab) = (sum(r0, r1), sum(g0, g1), sum(b0, b1));
        let l = luma4(ar, ag, ab);
        let chroma = |c: __m128, k: f32| {
            let f = _mm_add_ps(_mm_add_ps(_mm_set1_ps(128.0), _mm_div_ps(_mm_mul_ps(_mm_set1_ps(224.0), _mm_sub_ps(c, l)), _mm_set1_ps(k))), _mm_set1_ps(0.5));
            _mm_min_epi32(_mm_max_epi32(_mm_cvttps_epi32(f), _mm_set1_epi32(16)), _mm_set1_epi32(240))
        };
        let cb = chroma(ab, 1.8556);
        let cr = chroma(ar, 1.5748);
        u[0] = _mm_cvtsi128_si32(cb) as u8;
        u[1] = _mm_extract_epi32::<2>(cb) as u8;
        v[0] = _mm_cvtsi128_si32(cr) as u8;
        v[1] = _mm_extract_epi32::<2>(cr) as u8;
    }
    true
}

/// BT.709, limited range (Y 16–235, chroma 16–240), 4:2:0 with chroma from the average of each
/// 2×2 block. Luma is dithered like RGB; chroma is smooth enough not to need it. One pass over
/// row pairs.
pub fn yuv420(s: &Surface, out: &mut Vec<u8>) -> bool {
    let (w, h) = (s.rect.width(), s.rect.height());
    out.clear();
    out.resize(w * h + 2 * (w / 2) * (h / 2), 0);
    yuv420_into(s, out)
}

/// `yuv420` into a caller's buffer of exactly width·height·3/2 bytes; false if it is not that
/// size or the frame has an odd side.
pub fn yuv420_into(s: &Surface, out: &mut [u8]) -> bool {
    let (w, h) = (s.rect.width(), s.rect.height());
    if w % 2 != 0 || h % 2 != 0 || w == 0 || h == 0 || out.len() != w * h + 2 * (w / 2) * (h / 2) {
        return false;
    }
    let (ys, chroma) = out.split_at_mut(w * h);
    let (us, vs) = chroma.split_at_mut((w / 2) * (h / 2));
    yuv420_planes(s, ys, us, vs)
}

/// I420 of a surface (a whole frame, or a band of rows of one) into its rows of the three
/// planes. The dither follows frame rows (the surface's own y), so a band gives exactly the
/// bytes the whole frame would.
pub fn yuv420_planes(s: &Surface, ys: &mut [u8], us: &mut [u8], vs: &mut [u8]) -> bool {
    let (w, h) = (s.rect.width(), s.rect.height());
    let (cw, ch) = (w / 2, h / 2);
    if w % 2 != 0 || h % 2 != 0 || w == 0 || h == 0 || s.rect.y0 % 2 != 0 || ys.len() != w * h || us.len() != cw * ch || vs.len() != cw * ch {
        return false;
    }
    let base = s.rect.y0.max(0) as usize;
    let t = thresholds();
    let rows = s.px.chunks_exact(2 * w * 4).zip(ys.chunks_exact_mut(2 * w)).zip(us.chunks_exact_mut(cw).zip(vs.chunks_exact_mut(cw)));
    for (cy, ((src, yrows), (urow, vrow))) in rows.take(ch).enumerate() {
        let (r0, r1) = src.split_at(w * 4);
        let (y0, y1) = yrows.split_at_mut(w);
        let (t0, t1) = (row_thresholds(&t, base + 2 * cy), row_thresholds(&t, base + 2 * cy + 1));
        let groups = r0.chunks_exact(16).zip(r1.chunks_exact(16)).zip(y0.chunks_exact_mut(4).zip(y1.chunks_exact_mut(4))).zip(urow.chunks_exact_mut(2).zip(vrow.chunks_exact_mut(2)));
        for (g, (((p0, p1), (o0, o1)), (u, v))) in groups.enumerate() {
            let x = g * 4;
            #[cfg(any(target_arch = "wasm32", all(target_arch = "x86_64", target_feature = "sse4.1")))]
            if yuv_x4(p0, p1, &t0, &t1, x, o0, o1, u, v) {
                continue;
            }
            for k in 0..2 {
                let (a, b) = (k * 8, k * 2);
                let (cb, cr) = yuv_block(&p0[a..a + 8], &p1[a..a + 8], &t0, &t1, x + b, &mut o0[b..b + 2], &mut o1[b..b + 2]);
                u[k] = cb;
                v[k] = cr;
            }
        }
        // A width that is even but not a multiple of 4 leaves one block.
        if w % 4 == 2 {
            let x = w - 2;
            let (cb, cr) = yuv_block(&r0[x * 4..x * 4 + 8], &r1[x * 4..x * 4 + 8], &t0, &t1, x, &mut y0[x..x + 2], &mut y1[x..x + 2]);
            urow[cw - 1] = cb;
            vrow[cw - 1] = cr;
        }
    }
    true
}

// ---------------------------------------------------------------------------------------------
// PNG

fn crc_table() -> [u32; 256] {
    let mut t = [0u32; 256];
    for (n, v) in t.iter_mut().enumerate() {
        let mut c = n as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
        }
        *v = c;
    }
    t
}

fn crc32(table: &[u32; 256], parts: &[&[u8]]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for part in parts {
        for &b in *part {
            c = table[((c ^ b as u32) & 0xFF) as usize] ^ (c >> 8);
        }
    }
    c ^ 0xFFFF_FFFF
}

fn adler32(data: &[u8]) -> u32 {
    let (mut a, mut b) = (1u32, 0u32);
    for chunk in data.chunks(5552) {
        for &x in chunk {
            a += x as u32;
            b += a;
        }
        a %= 65521;
        b %= 65521;
    }
    (b << 16) | a
}

fn chunk(out: &mut Vec<u8>, table: &[u32; 256], kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    out.extend_from_slice(&crc32(table, &[kind, data]).to_be_bytes());
}

fn paeth(a: u8, b: u8, c: u8) -> u8 {
    let p = a as i16 + b as i16 - c as i16;
    let (pa, pb, pc) = ((p - a as i16).abs(), (p - b as i16).abs(), (p - c as i16).abs());
    if pa <= pb && pa <= pc {
        a
    } else if pb <= pc {
        b
    } else {
        c
    }
}

/// Filters every row with whichever of the five PNG filters gives the smallest sum of
/// absolute values (the usual heuristic), then deflates.
pub fn png(rgba: &[u8], w: usize, h: usize) -> Vec<u8> {
    let stride = w * 4;
    let mut raw = Vec::with_capacity((stride + 1) * h);
    let mut cand = vec![0u8; stride];
    let mut best = vec![0u8; stride];
    let zero = vec![0u8; stride];
    for y in 0..h {
        let row = &rgba[y * stride..(y + 1) * stride];
        let up = if y > 0 { &rgba[(y - 1) * stride..y * stride] } else { &zero[..] };
        let mut best_kind = 0u8;
        let mut best_score = u64::MAX;
        for kind in 0..5u8 {
            for i in 0..stride {
                let a = if i >= 4 { row[i - 4] } else { 0 };
                let b = up[i];
                let c = if i >= 4 { up[i - 4] } else { 0 };
                let x = row[i];
                cand[i] = match kind {
                    0 => x,
                    1 => x.wrapping_sub(a),
                    2 => x.wrapping_sub(b),
                    3 => x.wrapping_sub(((a as u16 + b as u16) / 2) as u8),
                    _ => x.wrapping_sub(paeth(a, b, c)),
                };
            }
            let score: u64 = cand.iter().map(|&v| (v as i8).unsigned_abs() as u64).sum();
            if score < best_score {
                best_score = score;
                best_kind = kind;
                best.copy_from_slice(&cand);
            }
        }
        raw.push(best_kind);
        raw.extend_from_slice(&best);
    }
    let mut z = vec![0x78, 0x01];
    deflate(&raw, &mut z);
    z.extend_from_slice(&adler32(&raw).to_be_bytes());

    let table = crc_table();
    let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&(w as u32).to_be_bytes());
    ihdr.extend_from_slice(&(h as u32).to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    chunk(&mut out, &table, b"IHDR", &ihdr);
    chunk(&mut out, &table, b"IDAT", &z);
    chunk(&mut out, &table, b"IEND", &[]);
    out
}

// ---------------------------------------------------------------------------------------------
// Deflate: LZ77 with hash chains, one block with the fixed Huffman codes.

struct Bits<'a> {
    out: &'a mut Vec<u8>,
    acc: u64,
    n: u32,
}

impl Bits<'_> {
    /// LSB-first, as deflate packs extra bits and block headers.
    fn put(&mut self, value: u32, count: u32) {
        self.acc |= (value as u64) << self.n;
        self.n += count;
        while self.n >= 8 {
            self.out.push(self.acc as u8);
            self.acc >>= 8;
            self.n -= 8;
        }
    }

    /// Huffman codes are defined MSB-first, so they go out bit-reversed.
    fn code(&mut self, code: u32, len: u32) {
        let mut rev = 0;
        for i in 0..len {
            rev |= ((code >> i) & 1) << (len - 1 - i);
        }
        self.put(rev, len);
    }

    fn flush(&mut self) {
        if self.n > 0 {
            self.out.push(self.acc as u8);
            self.acc = 0;
            self.n = 0;
        }
    }
}

const LEN_BASE: [u16; 29] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA: [u8; 29] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE: [u16; 30] = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA: [u8; 30] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

fn literal(bits: &mut Bits, v: u32) {
    match v {
        0..=143 => bits.code(0x30 + v, 8),
        144..=255 => bits.code(0x190 + v - 144, 9),
        256..=279 => bits.code(v - 256, 7),
        _ => bits.code(0xC0 + v - 280, 8),
    }
}

fn length(bits: &mut Bits, len: usize) {
    let mut i = LEN_BASE.len() - 1;
    while LEN_BASE[i] as usize > len {
        i -= 1;
    }
    literal(bits, 257 + i as u32);
    if LEN_EXTRA[i] > 0 {
        bits.put((len - LEN_BASE[i] as usize) as u32, LEN_EXTRA[i] as u32);
    }
}

fn distance(bits: &mut Bits, dist: usize) {
    let mut i = DIST_BASE.len() - 1;
    while DIST_BASE[i] as usize > dist {
        i -= 1;
    }
    bits.code(i as u32, 5);
    if DIST_EXTRA[i] > 0 {
        bits.put((dist - DIST_BASE[i] as usize) as u32, DIST_EXTRA[i] as u32);
    }
}

const WINDOW: usize = 32768;
const HASH: usize = 1 << 15;
const MAX_CHAIN: usize = 48;

pub fn deflate(data: &[u8], out: &mut Vec<u8>) {
    let mut bits = Bits { out, acc: 0, n: 0 };
    bits.put(1, 1); // final block
    bits.put(1, 2); // fixed Huffman
    let mut head = vec![-1i64; HASH];
    let mut prev = vec![-1i64; WINDOW];
    let hash = |i: usize| ((data[i] as usize) << 10 ^ (data[i + 1] as usize) << 5 ^ data[i + 2] as usize) & (HASH - 1);
    let insert = |head: &mut Vec<i64>, prev: &mut Vec<i64>, i: usize| {
        if i + 2 < data.len() {
            let h = hash(i);
            prev[i % WINDOW] = head[h];
            head[h] = i as i64;
        }
    };
    let mut i = 0;
    while i < data.len() {
        let mut best_len = 0;
        let mut best_dist = 0;
        if i + 2 < data.len() {
            let mut cand = head[hash(i)];
            let mut chain = 0;
            let max_len = (data.len() - i).min(258);
            while cand >= 0 && chain < MAX_CHAIN {
                let c = cand as usize;
                let dist = i - c;
                if dist == 0 || dist > WINDOW {
                    break;
                }
                let mut l = 0;
                while l < max_len && data[c + l] == data[i + l] {
                    l += 1;
                }
                if l > best_len {
                    best_len = l;
                    best_dist = dist;
                    if l == max_len {
                        break;
                    }
                }
                cand = prev[c % WINDOW];
                chain += 1;
            }
        }
        if best_len >= 3 {
            length(&mut bits, best_len);
            distance(&mut bits, best_dist);
            for k in 0..best_len {
                insert(&mut head, &mut prev, i + k);
            }
            i += best_len;
        } else {
            literal(&mut bits, data[i] as u32);
            insert(&mut head, &mut prev, i);
            i += 1;
        }
    }
    literal(&mut bits, 256);
    bits.flush();
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A minimal inflater for fixed-Huffman blocks, only to check our encoder round-trips.
    fn inflate_fixed(z: &[u8]) -> Vec<u8> {
        let data = &z[2..z.len() - 4];
        let mut pos = 0usize;
        let bit = |pos: &mut usize| -> u32 {
            let b = (data[*pos / 8] >> (*pos % 8)) & 1;
            *pos += 1;
            b as u32
        };
        let bits = |pos: &mut usize, n: u32| -> u32 {
            let mut v = 0;
            for i in 0..n {
                v |= bit(pos) << i;
            }
            v
        };
        let read_code = |pos: &mut usize| -> u32 {
            let mut code = 0u32;
            for len in 1..=9 {
                code = (code << 1) | bit(pos);
                match len {
                    7 if code <= 0x17 => return code + 256,
                    8 if (0x30..=0xBF).contains(&code) => return code - 0x30,
                    8 if (0xC0..=0xC7).contains(&code) => return code - 0xC0 + 280,
                    9 if (0x190..=0x1FF).contains(&code) => return code - 0x190 + 144,
                    _ => {}
                }
            }
            panic!("bad code")
        };
        assert_eq!(bits(&mut pos, 3), 0b011);
        let mut out = Vec::new();
        loop {
            let sym = read_code(&mut pos);
            if sym < 256 {
                out.push(sym as u8);
            } else if sym == 256 {
                break;
            } else {
                let i = (sym - 257) as usize;
                let len = LEN_BASE[i] as usize + bits(&mut pos, LEN_EXTRA[i] as u32) as usize;
                let mut d = 0u32;
                for _ in 0..5 {
                    d = (d << 1) | bit(&mut pos);
                }
                let dist = DIST_BASE[d as usize] as usize + bits(&mut pos, DIST_EXTRA[d as usize] as u32) as usize;
                for _ in 0..len {
                    let b = out[out.len() - dist];
                    out.push(b);
                }
            }
        }
        out
    }

    #[test]
    fn deflate_round_trips() {
        let mut data = Vec::new();
        for i in 0..20000u32 {
            data.push((i % 251) as u8);
            if i % 7 == 0 {
                data.extend_from_slice(b"tongue tongue tongue");
            }
        }
        let mut z = vec![0x78, 0x01];
        deflate(&data, &mut z);
        z.extend_from_slice(&adler32(&data).to_be_bytes());
        assert_eq!(inflate_fixed(&z), data);
        assert!(z.len() < data.len());
    }

    #[test]
    fn crc_of_iend() {
        let t = crc_table();
        assert_eq!(crc32(&t, &[b"IEND"]), 0xAE42_6082);
    }
}
