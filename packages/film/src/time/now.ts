import { easeOf, type Ease } from "../motion/ease.ts";
import { unlerp } from "../motion/math.ts";
import { frameOf, type At } from "./at.ts";

// The time, as a component sees it while a frame is drawn. Inside a scene the frame is local:
// 0 is the scene's first frame, wherever its clip sits on the timeline.

export interface Now {
  /** Frames since the start of the scene being drawn. Whole numbers, except inside `MotionBlur`,
   *  which draws moments between frames. */
  readonly frame: number;
  readonly fps: number;
  /** True before `at`. */
  before(at: At): boolean;
  /** True from `at` on. */
  after(at: At): boolean;
  /** Frames since `at` (negative before it). */
  since(at: At): number;
  /** 0 → 1 between two moments, eased. */
  progress(from: At, to: At, ease?: Ease): number;
}

let current: Now | null = null;
export const isDrawing = (): boolean => current !== null;

export function timeAt(frame: number, fps: number): Now {
  return {
    frame,
    fps,
    before: (at) => frame < frameOf(at),
    after: (at) => frame >= frameOf(at),
    since: (at) => frame - frameOf(at),
    progress: (from, to, ease = "linear") => easeOf(ease)(unlerp(frameOf(from), frameOf(to), frame)),
  };
}

/** The current time. Components are pure functions of it, so call it only while rendering. */
export function now(): Now {
  if (!current) throw new Error("now() can only be called while a frame is being drawn (inside a component or a scene's render).");
  return current;
}

/** Runs `fn` with `time` as the current time (the renderer does this for every scene it draws). */
export function withTime<T>(time: Now, fn: () => T): T {
  const previous = current;
  current = time;
  try {
    return fn();
  } finally {
    current = previous;
  }
}
