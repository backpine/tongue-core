export type Vec3 = readonly [number, number, number];
export type Ease = (progress: number) => number;
export type Beat = { readonly sec: number; readonly progress: number };
export type Timed<T> = T | ((beat: Beat) => T);

export const clamp = (value: number) => Math.max(0, Math.min(1, value));
export const linear: Ease = progress => progress;
export const smooth: Ease = progress => progress * progress * (3 - 2 * progress);
export const smoother: Ease = progress => progress ** 3 * (progress * (progress * 6 - 15) + 10);
export const settle: Ease = progress => 1 - (1 - progress) ** 3;

function isAnimation<T>(value: T | ((beat: Beat) => T)): value is (beat: Beat) => T {
  return typeof value === "function";
}

export function read<T>(value: Timed<T>, beat: Beat): T {
  return isAnimation(value) ? value(beat) : value;
}

export function mix(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

export function mixVector(from: Vec3, to: Vec3, t: number): Vec3 {
  return [mix(from[0], to[0], t), mix(from[1], to[1], t), mix(from[2], to[2], t)];
}

type Key<T> = readonly [time: number, value: T, easing?: Ease];

function keyed<T>(interpolate: (from: T, to: T, t: number) => T, first: Key<T>, rest: readonly Key<T>[]): (beat: Beat) => T {
  let time = first[0];
  if (!Number.isFinite(time)) throw new Error("Key times must be finite");
  for (const key of rest) {
    if (!Number.isFinite(key[0]) || key[0] <= time) throw new Error("Key times must be strictly increasing");
    time = key[0];
  }
  return beat => {
    let previous = first;
    for (const next of rest) {
      if (beat.sec <= next[0]) {
        const progress = clamp((beat.sec - previous[0]) / (next[0] - previous[0]));
        return interpolate(previous[1], next[1], (next[2] ?? smooth)(progress));
      }
      previous = next;
    }
    return previous[1];
  };
}

// Key times are seconds from the start of a shot.
export function keys(first: Key<number>, ...rest: Key<number>[]) {
  return keyed(mix, first, rest);
}

export function path(first: Key<Vec3>, ...rest: Key<Vec3>[]) {
  return keyed(mixVector, first, rest);
}

export function degrees(value: number): number {
  return value * Math.PI / 180;
}

export function orbit(options: {
  readonly from: number;
  readonly to: number;
  readonly radius: number | readonly [number, number];
  readonly height: number | readonly [number, number];
  readonly center?: Vec3;
  readonly ease?: Ease;
}): (beat: Beat) => Vec3 {
  const center = options.center ?? [0, 0, 0];
  return beat => {
    const t = (options.ease ?? smoother)(beat.progress);
    const theta = degrees(mix(options.from, options.to, t));
    const distance = typeof options.radius === "number" ? options.radius : mix(...options.radius, t);
    const y = typeof options.height === "number" ? options.height : mix(...options.height, t);
    return [center[0] + distance * Math.sin(theta), center[1] + y, center[2] + distance * Math.cos(theta)];
  };
}

export function pan(from: Vec3, to: Vec3, ease: Ease = smoother): (beat: Beat) => Vec3 {
  return beat => mixVector(from, to, ease(beat.progress));
}

export function reveal(from = 0.15, fade = 0.4): (beat: Beat) => number {
  return beat => smooth(clamp((beat.sec - from) / fade));
}
