import { clamp, cos, exp, pow, sin } from "./math.ts";

export type EaseFn = (t: number) => number;
export type EaseName = "linear" | "glide" | "settle" | "snap" | "in" | "out" | "swift";
export type Ease = EaseName | EaseFn;

/** CSS cubic-bezier(x1, y1, x2, y2), solved for x with Newton steps and a bisection fallback. */
export function bezier(x1: number, y1: number, x2: number, y2: number): EaseFn {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const xAt = (s: number) => ((ax * s + bx) * s + cx) * s;
  const yAt = (s: number) => ((ay * s + by) * s + cy) * s;
  const slope = (s: number) => (3 * ax * s + 2 * bx) * s + cx;
  return (t) => {
    const x = clamp(t, 0, 1);
    let s = x;
    for (let i = 0; i < 8; i++) {
      const d = slope(s);
      if (Math.abs(d) < 1e-7) break;
      const next = s - (xAt(s) - x) / d;
      if (Math.abs(next - s) < 1e-9) { s = next; break; }
      s = next;
    }
    if (s < 0 || s > 1 || Math.abs(xAt(s) - x) > 1e-6) {
      let lo = 0, hi = 1;
      s = x;
      for (let i = 0; i < 40; i++) {
        if (xAt(s) < x) lo = s; else hi = s;
        s = (lo + hi) / 2;
      }
    }
    return yAt(s);
  };
}

const eases: Readonly<Record<EaseName, EaseFn>> = {
  linear: (t) => clamp(t, 0, 1),
  // A camera move: unhurried start, long soft landing.
  glide: bezier(0.65, 0, 0.25, 1),
  // Arrivals: fast then gently settling.
  settle: bezier(0.16, 1, 0.3, 1),
  // Quick, decisive moves for transitions into text.
  snap: bezier(0.7, 0, 0.1, 1),
  in: bezier(0.55, 0, 1, 0.45),
  out: bezier(0, 0.55, 0.45, 1),
  swift: bezier(0.4, 0, 0.2, 1),
};

export const easeOf = (ease: Ease): EaseFn => (typeof ease === "function" ? ease : eases[ease]);

export interface SpringConfig {
  readonly stiffness: number;
  readonly damping: number;
  readonly mass?: number;
}

/** Closed-form damped spring from 0 to 1, evaluated at `seconds`: O(1) at any time, so any
 *  frame can be rendered on its own without simulating the ones before it. */
export function springAt({ stiffness, damping, mass = 1 }: SpringConfig, seconds: number): number {
  if (seconds <= 0) return 0;
  const w0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const t = seconds;
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const envelope = exp(-zeta * w0 * t);
    return 1 - envelope * (cos(wd * t) + ((zeta * w0) / wd) * sin(wd * t));
  }
  if (zeta === 1) return 1 - exp(-w0 * t) * (1 + w0 * t);
  const s = w0 * Math.sqrt(zeta * zeta - 1);
  const r1 = -zeta * w0 + s, r2 = -zeta * w0 - s;
  return 1 - (r2 * exp(r1 * t) - r1 * exp(r2 * t)) / (r2 - r1);
}

/** Seconds until the spring stays within `epsilon` of rest (searched in 1/60 s steps). */
export function springDuration(config: SpringConfig, epsilon = 0.002): number {
  let last = 0;
  for (let i = 1; i < 60 * 10; i++) {
    const t = i / 60;
    if (Math.abs(1 - springAt(config, t)) > epsilon) last = t;
  }
  return last;
}

/** Smoothstep with an exponent, for opacity ramps that should not look linear. */
export const smooth = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
export const easeOutPow = (t: number, p: number) => 1 - pow(1 - clamp(t, 0, 1), p);
