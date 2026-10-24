// Deterministic math. Bun runs JavaScriptCore and browsers run V8; their Math.sin, Math.exp and
// Math.pow may differ in the last bit, which would make the same frame differ between the
// player and the render. Everything here uses only + − × ÷, sqrt and exact bit manipulation,
// which IEEE 754 defines exactly, so every host computes identical results.

const scratch = new DataView(new ArrayBuffer(8));
const LN2_HI = 6.93147180369123816490e-1;
const LN2_LO = 1.90821492927058770002e-10;
const INV_LN2 = 1.44269504088896338700;
const PI_2_HI = 1.57079632673412561417;
const PI_2_LO = 6.07710050650619224932e-11;

export const PI = 3.141592653589793;

/** 2^k for an integer k, built from the exponent bits (exact). */
function pow2(k: number): number {
  if (k > 1023) return Infinity;
  if (k < -1022) return pow2(k + 600) * pow2(-600);
  scratch.setUint32(0, ((k + 1023) << 20) >>> 0);
  scratch.setUint32(4, 0);
  return scratch.getFloat64(0);
}

export function exp(x: number): number {
  if (x !== x) return x;
  if (x > 709.7) return Infinity;
  if (x < -745) return 0;
  const k = Math.round(x * INV_LN2);
  const r = x - k * LN2_HI - k * LN2_LO;
  // Taylor series on |r| ≤ ln2/2, enough terms for full double precision.
  let term = 1;
  let sum = 1;
  for (let n = 1; n <= 16; n++) {
    term = (term * r) / n;
    sum += term;
  }
  return sum * pow2(k);
}

export function log(x: number): number {
  if (x !== x || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;
  scratch.setFloat64(0, x);
  const hi = scratch.getUint32(0);
  let e = ((hi >>> 20) & 0x7ff) - 1023;
  // Subnormals: scale up first.
  if (e === -1023) return log(x * pow2(54)) - 54 * (LN2_HI + LN2_LO);
  scratch.setUint32(0, (hi & 0x800fffff) | 0x3ff00000);
  let m = scratch.getFloat64(0); // in [1, 2)
  if (m > 1.4142135623730951) { m /= 2; e += 1; }
  // log(m) = 2·atanh(s), s = (m − 1)/(m + 1), |s| < 0.172.
  const s = (m - 1) / (m + 1);
  const s2 = s * s;
  let term = s;
  let sum = 0;
  for (let n = 1; n <= 41; n += 2) {
    sum += term / n;
    term *= s2;
  }
  return 2 * sum + e * LN2_HI + e * LN2_LO;
}

/** x^y. Integer exponents are exact repeated multiplication; others go through exp/log. */
export function pow(x: number, y: number): number {
  if (y === 0) return 1;
  if (Number.isInteger(y) && Math.abs(y) <= 64) {
    let result = 1;
    let base = y < 0 ? 1 / x : x;
    let n = Math.abs(y);
    while (n > 0) {
      if (n & 1) result *= base;
      base *= base;
      n >>= 1;
    }
    return result;
  }
  if (x < 0) return NaN;
  if (x === 0) return y > 0 ? 0 : Infinity;
  return exp(y * log(x));
}

// sin/cos kernels on |r| ≤ π/4.
function sinKernel(r: number): number {
  const r2 = r * r;
  let term = r;
  let sum = r;
  for (let n = 1; n <= 9; n++) {
    term *= -r2 / ((2 * n) * (2 * n + 1));
    sum += term;
  }
  return sum;
}
function cosKernel(r: number): number {
  const r2 = r * r;
  let term = 1;
  let sum = 1;
  for (let n = 1; n <= 9; n++) {
    term *= -r2 / ((2 * n - 1) * (2 * n));
    sum += term;
  }
  return sum;
}
function reduce(x: number): { readonly q: number; readonly r: number } {
  const q = Math.round(x / (PI_2_HI + PI_2_LO));
  return { q: ((q % 4) + 4) % 4, r: x - q * PI_2_HI - q * PI_2_LO };
}

export function sin(x: number): number {
  const { q, r } = reduce(x);
  return q === 0 ? sinKernel(r) : q === 1 ? cosKernel(r) : q === 2 ? -sinKernel(r) : -cosKernel(r);
}
export function cos(x: number): number {
  const { q, r } = reduce(x);
  return q === 0 ? cosKernel(r) : q === 1 ? -sinKernel(r) : q === 2 ? -cosKernel(r) : sinKernel(r);
}

export const sinh = (x: number) => (exp(x) - exp(-x)) / 2;
export const cosh = (x: number) => (exp(x) + exp(-x)) / 2;
export function tanh(x: number): number {
  if (x > 20) return 1;
  if (x < -20) return -1;
  const e2 = exp(2 * x);
  return (e2 - 1) / (e2 + 1);
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const radians = (degrees: number) => (degrees * PI) / 180;
/** Where t sits between a and b, clamped to 0..1. */
export const unlerp = (a: number, b: number, t: number) => (b === a ? (t >= b ? 1 : 0) : clamp((t - a) / (b - a), 0, 1));
