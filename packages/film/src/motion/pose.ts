import { easeOf, springAt, springDuration, type Ease, type SpringConfig } from "./ease.ts";
import { clamp, lerp } from "./math.ts";

/** How far something is from its resting state. Every field is optional; missing means "at rest". */
export interface Pose {
  readonly x?: number;
  readonly y?: number;
  readonly scale?: number;
  /** Degrees, in the screen plane. */
  readonly rotate?: number;
  /** Degrees around the vertical axis (CSS rotateY), drawn with perspective. */
  readonly turn?: number;
  /** Degrees around the horizontal axis (CSS rotateX), drawn with perspective. */
  readonly tilt?: number;
  readonly opacity?: number;
  readonly blur?: number;
  readonly brightness?: number;
  /** A circular reveal: 0 is closed, 1 fully open. */
  readonly iris?: number;
}

export interface FullPose {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly rotate: number;
  readonly turn: number;
  readonly tilt: number;
  readonly opacity: number;
  readonly blur: number;
  readonly brightness: number;
  readonly iris: number;
}

export const rest: FullPose = { x: 0, y: 0, scale: 1, rotate: 0, turn: 0, tilt: 0, opacity: 1, blur: 0, brightness: 1, iris: 1 };

export const full = (pose: Pose): FullPose => ({
  x: pose.x ?? rest.x,
  y: pose.y ?? rest.y,
  scale: pose.scale ?? rest.scale,
  rotate: pose.rotate ?? rest.rotate,
  turn: pose.turn ?? rest.turn,
  tilt: pose.tilt ?? rest.tilt,
  opacity: pose.opacity ?? rest.opacity,
  blur: pose.blur ?? rest.blur,
  brightness: pose.brightness ?? rest.brightness,
  iris: pose.iris ?? rest.iris,
});

export const mixPose = (a: FullPose, b: FullPose, t: number): FullPose => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  scale: lerp(a.scale, b.scale, t),
  rotate: lerp(a.rotate, b.rotate, t),
  turn: lerp(a.turn, b.turn, t),
  tilt: lerp(a.tilt, b.tilt, t),
  // Opacity, blur and brightness should not overshoot when a spring does.
  opacity: clamp(lerp(a.opacity, b.opacity, t), 0, 1),
  blur: Math.max(0, lerp(a.blur, b.blur, t)),
  brightness: Math.max(0, lerp(a.brightness, b.brightness, t)),
  iris: clamp(lerp(a.iris, b.iris, t), 0, 1),
});

/** Two poses applied one after the other (an element entering inside a group that is leaving). */
export const composePose = (a: FullPose, b: FullPose): FullPose => ({
  x: a.x + b.x,
  y: a.y + b.y,
  scale: a.scale * b.scale,
  rotate: a.rotate + b.rotate,
  turn: a.turn + b.turn,
  tilt: a.tilt + b.tilt,
  opacity: a.opacity * b.opacity,
  blur: a.blur + b.blur,
  brightness: a.brightness * b.brightness,
  iris: Math.min(a.iris, b.iris),
});

export const isRest = (p: FullPose) =>
  p.x === 0 && p.y === 0 && p.scale === 1 && p.rotate === 0 && p.turn === 0 && p.tilt === 0 && p.opacity === 1 && p.blur === 0 && p.brightness === 1 && p.iris === 1;

export interface EnterSpec {
  readonly kind: "enter";
  readonly from: Pose;
  readonly frames?: number;
  readonly ease?: Ease;
  /** When set, the move follows this spring instead of `frames` and `ease`. */
  readonly spring?: SpringConfig;
}
export interface ExitSpec {
  readonly kind: "exit";
  readonly to: Pose;
  readonly frames?: number;
  readonly ease?: Ease;
}

export const enter = (spec: Omit<EnterSpec, "kind">): EnterSpec => ({ kind: "enter", ...spec });
export const exit = (spec: Omit<ExitSpec, "kind">): ExitSpec => ({ kind: "exit", ...spec });

export type EnterPreset = EnterSpec | "fade" | "rise" | "pop" | "iris" | "none";
export type ExitPreset = ExitSpec | "fade" | "drop" | "lift" | "recede" | "none";

const enters: Readonly<Record<Exclude<EnterPreset, EnterSpec>, EnterSpec>> = {
  fade: enter({ from: { opacity: 0 }, frames: 10, ease: "out" }),
  rise: enter({ from: { y: 26, opacity: 0, blur: 4 }, frames: 16, ease: "settle" }),
  pop: enter({ from: { scale: 0.6, opacity: 0 }, spring: { stiffness: 420, damping: 22 } }),
  iris: enter({ from: { iris: 0 }, frames: 20, ease: "snap" }),
  none: enter({ from: {}, frames: 0 }),
};
const exits: Readonly<Record<Exclude<ExitPreset, ExitSpec>, ExitSpec>> = {
  fade: exit({ to: { opacity: 0 }, frames: 10, ease: "in" }),
  drop: exit({ to: { y: 24, opacity: 0, blur: 4 }, frames: 9, ease: "in" }),
  lift: exit({ to: { y: -24, opacity: 0, blur: 4 }, frames: 10, ease: "in" }),
  recede: exit({ to: { scale: 0.86, turn: 9, opacity: 0, brightness: 0.55, blur: 3 }, frames: 18, ease: "glide" }),
  none: exit({ to: {}, frames: 0 }),
};

export const enterSpec = (p: EnterPreset): EnterSpec => (typeof p === "string" ? enters[p] : p);
export const exitSpec = (p: ExitPreset): ExitSpec => (typeof p === "string" ? exits[p] : p);

/** Frames an enter takes to come to rest (springs are measured). */
export function enterLength(spec: EnterSpec, fps: number): number {
  if (spec.spring) return Math.ceil(springDuration(spec.spring) * fps);
  return spec.frames ?? 12;
}
export const exitLength = (spec: ExitSpec) => spec.frames ?? 10;

/** The pose `frames` after an enter began (negative: not started). */
export function enterPose(spec: EnterSpec, frames: number, fps: number): FullPose {
  const from = full(spec.from);
  if (frames < 0) return from;
  const t = spec.spring ? springAt(spec.spring, frames / fps) : easeOf(spec.ease ?? "settle")((spec.frames ?? 12) === 0 ? 1 : frames / (spec.frames ?? 12));
  return mixPose(from, rest, t);
}

/** The pose `frames` after an exit began (negative: still at rest). */
export function exitPose(spec: ExitSpec, frames: number): FullPose {
  if (frames < 0) return rest;
  const length = exitLength(spec);
  const t = length === 0 ? 1 : easeOf(spec.ease ?? "in")(frames / length);
  return mixPose(rest, full(spec.to), t);
}
