import type { FrameWindow } from "./view.ts";

// The ruler: labelled ticks at a step that reads well at the current zoom (frames, then 1, 2, 5,
// 10, 15 and 30 seconds, then minutes, then hours), and finer ticks between them; and the
// timecodes they are labelled with. Ticks are made for a frame window (view.ts), so they change
// when the window or the step does, not on every scrolled pixel.

/** Labelled ticks are at least this far apart, and minor ones this far. */
export const LABEL_SPACING = 80;
export const MINOR_SPACING = 8;

export interface Tick {
  readonly frame: number;
  /** Labelled (major) or not. */
  readonly major: boolean;
  /** The label of a major tick. */
  readonly label: string | null;
}

export interface Ruler {
  /** Frames between labelled ticks, and between minor ones. */
  readonly step: number;
  readonly minor: number;
  readonly ticks: ReadonlyArray<Tick>;
}

/** Steps in seconds a ruler may label at, finest first. */
const SECOND_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];
/** Frame steps under a second. */
const FRAME_STEPS = [1, 2, 5, 10, 15];

/** The frame steps a ruler may use at `fps`, finest first. */
function steps(fps: number): ReadonlyArray<number> {
  const frames = FRAME_STEPS.filter((f) => f < fps);
  return [...frames, ...SECOND_STEPS.map((s) => Math.round(s * fps))];
}

/** The finest step whose ticks are at least `spacing` pixels apart. */
export function stepFor(pxPerFrame: number, fps: number, spacing = LABEL_SPACING): number {
  const all = steps(fps);
  return all.find((s) => s * pxPerFrame >= spacing) ?? all[all.length - 1] ?? 1;
}

/** The minor step under a major one: the finest of its divisions that is at least MINOR_SPACING apart. */
export function minorFor(step: number, pxPerFrame: number): number {
  for (const parts of [10, 5, 4, 2]) {
    const minor = step / parts;
    if (Number.isInteger(minor) && minor * pxPerFrame >= MINOR_SPACING) return minor;
  }
  return step;
}

const two = (n: number) => String(n).padStart(2, "0");

/** A ruler label: "0:05", "1:30", "1:02:03"; frames after a colon when the step is under a second ("0:05:12"). */
export function rulerLabel(frame: number, fps: number, step: number): string {
  const whole = Math.floor(frame / fps);
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60;
  const clock = h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
  return step < fps ? `${clock}:${two(Math.round(frame - whole * fps))}` : clock;
}

/** HH:MM:SS:FF, non-drop: the playhead's readout. */
export function timecode(frame: number, fps: number): string {
  const f = Math.max(0, Math.floor(frame));
  const rate = Math.max(1, Math.round(fps));
  const whole = Math.floor(f / rate);
  return `${two(Math.floor(whole / 3600))}:${two(Math.floor((whole % 3600) / 60))}:${two(whole % 60)}:${two(f % rate)}`;
}

/** The ruler over a window at a zoom. */
export function ruler(window: FrameWindow, pxPerFrame: number, fps: number): Ruler {
  const step = stepFor(pxPerFrame, fps);
  const minor = minorFor(step, pxPerFrame);
  const ticks: Array<Tick> = [];
  for (let f = Math.ceil(window.from / minor) * minor; f <= window.to; f += minor) {
    const major = f % step === 0;
    ticks.push({ frame: f, major, label: major ? rulerLabel(f, fps, step) : null });
  }
  return { step, minor, ticks };
}
