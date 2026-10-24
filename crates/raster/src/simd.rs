//! One pixel (premultiplied RGBA) as a four-lane float vector. On wasm32 this is a simd128
//! register, on x86_64 an SSE register; elsewhere four scalars. Every operation is the same IEEE
//! add/sub/mul/min/max per lane in the same order, so all of them give identical bits.

#[cfg(target_arch = "wasm32")]
mod imp {
    use core::arch::wasm32::*;

    #[derive(Clone, Copy)]
    pub struct F4(v128);

    impl F4 {
        #[inline(always)]
        pub fn new(v: [f32; 4]) -> F4 {
            F4(f32x4(v[0], v[1], v[2], v[3]))
        }
        #[inline(always)]
        pub fn splat(v: f32) -> F4 {
            F4(f32x4_splat(v))
        }
        /// The first four floats of `p` (zeros if it is shorter).
        #[inline(always)]
        pub fn load(p: &[f32]) -> F4 {
            if p.len() < 4 {
                return F4::splat(0.0);
            }
            // SAFETY: four floats are readable at p (checked above); v128_load allows any alignment.
            F4(unsafe { v128_load(p.as_ptr().cast::<v128>()) })
        }
        /// Two adjacent pixels (the first eight floats of `p`) with one bounds check.
        #[inline(always)]
        pub fn load_pair(p: &[f32]) -> (F4, F4) {
            if p.len() < 8 {
                return (F4::load(p), F4::load(p.get(4..).unwrap_or(&[])));
            }
            let ptr = p.as_ptr().cast::<v128>();
            // SAFETY: eight floats are readable at p (checked above); unaligned loads are allowed.
            unsafe { (F4(v128_load(ptr)), F4(v128_load(ptr.add(1)))) }
        }
        #[inline(always)]
        pub fn store(self, p: &mut [f32]) {
            if p.len() >= 4 {
                // SAFETY: four floats are writable at p (checked above).
                unsafe { v128_store(p.as_mut_ptr().cast::<v128>(), self.0) }
            }
        }
        #[inline(always)]
        pub fn add(self, o: F4) -> F4 {
            F4(f32x4_add(self.0, o.0))
        }
        #[inline(always)]
        pub fn sub(self, o: F4) -> F4 {
            F4(f32x4_sub(self.0, o.0))
        }
        #[inline(always)]
        pub fn mul(self, o: F4) -> F4 {
            F4(f32x4_mul(self.0, o.0))
        }
        #[inline(always)]
        pub fn scale(self, k: f32) -> F4 {
            F4(f32x4_mul(self.0, f32x4_splat(k)))
        }
        #[inline(always)]
        pub fn a(self) -> f32 {
            f32x4_extract_lane::<3>(self.0)
        }
        #[inline(always)]
        pub fn lanes(self) -> [f32; 4] {
            [f32x4_extract_lane::<0>(self.0), f32x4_extract_lane::<1>(self.0), f32x4_extract_lane::<2>(self.0), f32x4_extract_lane::<3>(self.0)]
        }
        /// True when every lane is ≤ 0 (a transparent premultiplied pixel).
        #[inline(always)]
        pub fn is_clear(self) -> bool {
            !v128_any_true(f32x4_gt(self.0, f32x4_splat(0.0)))
        }
        /// Four bytes (one RGBA8 texel) widened to floats, without per-lane inserts.
        #[inline(always)]
        pub fn from_rgba8(p: &[u8]) -> F4 {
            if p.len() < 4 {
                return F4::splat(0.0);
            }
            let bits = u32::from_le_bytes([p[0], p[1], p[2], p[3]]);
            let v = u32x4_splat(bits);
            F4(f32x4_convert_u32x4(u32x4_extend_low_u16x8(u16x8_extend_low_u8x16(v))))
        }
    }
}

#[cfg(target_arch = "x86_64")]
mod imp {
    // SSE2 is part of x86-64 itself, so these need no runtime detection. Each operation is the
    // same IEEE op per lane as the simd128 version, so the bits match the browser's.
    use core::arch::x86_64::*;

    #[derive(Clone, Copy)]
    pub struct F4(__m128);

    impl F4 {
        #[inline(always)]
        pub fn new(v: [f32; 4]) -> F4 {
            // SAFETY: SSE2 is always available on x86_64.
            F4(unsafe { _mm_setr_ps(v[0], v[1], v[2], v[3]) })
        }
        #[inline(always)]
        pub fn splat(v: f32) -> F4 {
            // SAFETY: as above.
            F4(unsafe { _mm_set1_ps(v) })
        }
        #[inline(always)]
        pub fn load(p: &[f32]) -> F4 {
            if p.len() < 4 {
                return F4::splat(0.0);
            }
            // SAFETY: four floats are readable at p (checked above); loadu allows any alignment.
            F4(unsafe { _mm_loadu_ps(p.as_ptr()) })
        }
        #[inline(always)]
        pub fn load_pair(p: &[f32]) -> (F4, F4) {
            if p.len() < 8 {
                return (F4::load(p), F4::load(p.get(4..).unwrap_or(&[])));
            }
            // SAFETY: eight floats are readable at p (checked above).
            unsafe { (F4(_mm_loadu_ps(p.as_ptr())), F4(_mm_loadu_ps(p.as_ptr().add(4)))) }
        }
        #[inline(always)]
        pub fn store(self, p: &mut [f32]) {
            if p.len() >= 4 {
                // SAFETY: four floats are writable at p (checked above).
                unsafe { _mm_storeu_ps(p.as_mut_ptr(), self.0) }
            }
        }
        #[inline(always)]
        pub fn add(self, o: F4) -> F4 {
            // SAFETY: SSE2.
            F4(unsafe { _mm_add_ps(self.0, o.0) })
        }
        #[inline(always)]
        pub fn sub(self, o: F4) -> F4 {
            // SAFETY: SSE2.
            F4(unsafe { _mm_sub_ps(self.0, o.0) })
        }
        #[inline(always)]
        pub fn mul(self, o: F4) -> F4 {
            // SAFETY: SSE2.
            F4(unsafe { _mm_mul_ps(self.0, o.0) })
        }
        #[inline(always)]
        pub fn scale(self, k: f32) -> F4 {
            // SAFETY: SSE2.
            F4(unsafe { _mm_mul_ps(self.0, _mm_set1_ps(k)) })
        }
        #[inline(always)]
        pub fn a(self) -> f32 {
            // SAFETY: SSE2.
            unsafe { _mm_cvtss_f32(_mm_shuffle_ps::<0xFF>(self.0, self.0)) }
        }
        #[inline(always)]
        pub fn lanes(self) -> [f32; 4] {
            let mut out = [0.0f32; 4];
            // SAFETY: out has four floats.
            unsafe { _mm_storeu_ps(out.as_mut_ptr(), self.0) };
            out
        }
        /// True when every lane is ≤ 0 (NaN lanes count as clear, as in simd128).
        #[inline(always)]
        pub fn is_clear(self) -> bool {
            // SAFETY: SSE2.
            unsafe { _mm_movemask_ps(_mm_cmpgt_ps(self.0, _mm_setzero_ps())) == 0 }
        }
        #[inline(always)]
        pub fn from_rgba8(p: &[u8]) -> F4 {
            if p.len() < 4 {
                return F4::splat(0.0);
            }
            let bits = i32::from_le_bytes([p[0], p[1], p[2], p[3]]);
            // SAFETY: SSE2. Bytes widen to u16 then u32 against zero, then convert (all < 2^31).
            unsafe {
                let z = _mm_setzero_si128();
                let v = _mm_unpacklo_epi16(_mm_unpacklo_epi8(_mm_cvtsi32_si128(bits), z), z);
                F4(_mm_cvtepi32_ps(v))
            }
        }
    }
}

#[cfg(not(any(target_arch = "wasm32", target_arch = "x86_64")))]
mod imp {
    #[derive(Clone, Copy)]
    pub struct F4([f32; 4]);

    impl F4 {
        #[inline(always)]
        pub fn new(v: [f32; 4]) -> F4 {
            F4(v)
        }
        #[inline(always)]
        pub fn splat(v: f32) -> F4 {
            F4([v; 4])
        }
        #[inline(always)]
        pub fn load(p: &[f32]) -> F4 {
            if p.len() < 4 {
                return F4([0.0; 4]);
            }
            F4([p[0], p[1], p[2], p[3]])
        }
        #[inline(always)]
        pub fn load_pair(p: &[f32]) -> (F4, F4) {
            (F4::load(p), F4::load(p.get(4..).unwrap_or(&[])))
        }
        #[inline(always)]
        pub fn store(self, p: &mut [f32]) {
            if p.len() >= 4 {
                p[..4].copy_from_slice(&self.0);
            }
        }
        #[inline(always)]
        fn zip(self, o: F4, f: impl Fn(f32, f32) -> f32) -> F4 {
            F4([f(self.0[0], o.0[0]), f(self.0[1], o.0[1]), f(self.0[2], o.0[2]), f(self.0[3], o.0[3])])
        }
        #[inline(always)]
        pub fn add(self, o: F4) -> F4 {
            self.zip(o, |a, b| a + b)
        }
        #[inline(always)]
        pub fn sub(self, o: F4) -> F4 {
            self.zip(o, |a, b| a - b)
        }
        #[inline(always)]
        pub fn mul(self, o: F4) -> F4 {
            self.zip(o, |a, b| a * b)
        }
        #[inline(always)]
        pub fn scale(self, k: f32) -> F4 {
            F4([self.0[0] * k, self.0[1] * k, self.0[2] * k, self.0[3] * k])
        }
        #[inline(always)]
        pub fn a(self) -> f32 {
            self.0[3]
        }
        #[inline(always)]
        pub fn lanes(self) -> [f32; 4] {
            self.0
        }
        #[inline(always)]
        pub fn is_clear(self) -> bool {
            self.0.iter().all(|v| *v <= 0.0)
        }
        #[inline(always)]
        pub fn from_rgba8(p: &[u8]) -> F4 {
            if p.len() < 4 {
                return F4([0.0; 4]);
            }
            F4([p[0] as f32, p[1] as f32, p[2] as f32, p[3] as f32])
        }
    }
}

pub use imp::F4;

impl F4 {
    /// `self + (o − self)·t`
    #[inline(always)]
    pub fn lerp(self, o: F4, t: f32) -> F4 {
        self.add(o.sub(self).scale(t))
    }
}

/// Source-over of premultiplied `c` at coverage `cov` onto the pixel at `p`.
#[inline(always)]
pub fn blend(p: &mut [f32], c: F4, cov: f32) {
    let a = c.a();
    if cov >= 1.0 && a >= 1.0 {
        c.store(p);
        return;
    }
    let k = 1.0 - a * cov;
    c.scale(cov).add(F4::load(p).scale(k)).store(p);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blend_matches_scalar_formula() {
        let mut p = [0.2f32, 0.3, 0.4, 1.0];
        blend(&mut p, F4::new([0.25, 0.1, 0.0, 0.5]), 0.5);
        let k = 1.0 - 0.5 * 0.5;
        assert_eq!(p, [0.25 * 0.5 + 0.2 * k, 0.1 * 0.5 + 0.3 * k, 0.0 * 0.5 + 0.4 * k, 0.5 * 0.5 + 1.0 * k]);
    }
}
