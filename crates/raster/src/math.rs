//! Deterministic math. Only IEEE basic operations (and sqrt and floor, which IEEE defines
//! exactly) so the same inputs give the same bits on every host, native or WebAssembly. The
//! platform `expf` differs between libms, so we never call it.

const LN2_HI: f32 = 0.693_145_75;
const LN2_LO: f32 = 1.428_606_8e-6;
const LOG2E: f32 = 1.442_695;

/// e^x, accurate to a few ulps over the range shadows and blurs use.
pub fn exp(x: f32) -> f32 {
    if x.is_nan() {
        return x;
    }
    if x > 88.0 {
        return f32::INFINITY;
    }
    if x < -87.0 {
        return 0.0;
    }
    // e^x = 2^n · e^r with |r| ≤ ln2/2, where a degree-6 Taylor polynomial is plenty.
    let n = (x * LOG2E + 0.5).floor();
    let r = x - n * LN2_HI - n * LN2_LO;
    let p = 1.0 + r * (1.0 + r * (0.5 + r * (1.0 / 6.0 + r * (1.0 / 24.0 + r * (1.0 / 120.0 + r * (1.0 / 720.0))))));
    p * f32::from_bits(((n as i32 + 127) as u32) << 23)
}

/// The error function (Abramowitz–Stegun 7.1.27, max error ~5e-4), enough for soft shadows.
pub fn erf(x: f32) -> f32 {
    let s = if x < 0.0 { -1.0 } else { 1.0 };
    let a = x.abs();
    let t = 1.0 + (0.278_393 + (0.230_389 + 0.078_108 * (a * a)) * a) * a;
    let t2 = t * t;
    s - s / (t2 * t2)
}

/// `v` limited to `lo..=hi`. Unlike `f32::clamp` it never panics (NaN maps to `lo`).
#[inline(always)]
pub fn clampf(v: f32, lo: f32, hi: f32) -> f32 {
    if v > lo {
        if v < hi {
            v
        } else {
            hi
        }
    } else {
        lo
    }
}

/// The smaller of two floats by plain comparison. `f32::min` carries NaN rules that cost extra
/// instructions on wasm (whose own min propagates NaN); our values are never NaN.
#[inline(always)]
pub fn minf(a: f32, b: f32) -> f32 {
    if a < b {
        a
    } else {
        b
    }
}

/// The larger of two floats by plain comparison (see `minf`).
#[inline(always)]
pub fn maxf(a: f32, b: f32) -> f32 {
    if a > b {
        a
    } else {
        b
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exp_matches_std_closely() {
        let mut x = -20.0f32;
        while x < 20.0 {
            let want = x.exp();
            let got = exp(x);
            assert!(((got - want) / want).abs() < 2e-6, "exp({x}) = {got}, want {want}");
            x += 0.173;
        }
    }

    #[test]
    fn erf_is_odd_and_bounded() {
        assert!((erf(0.0)).abs() < 1e-6);
        assert!((erf(3.0) - 1.0).abs() < 1e-3);
        assert!((erf(-1.0) + erf(1.0)).abs() < 1e-6);
        assert!((erf(1.0) - 0.842_700_8).abs() < 1e-3);
    }

    #[test]
    fn clamp_never_panics() {
        assert_eq!(clampf(f32::NAN, 0.0, 1.0), 0.0);
        assert_eq!(clampf(2.0, 1.0, 0.0), 0.0);
    }
}
