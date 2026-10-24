// Moments. Inside a scene every moment counts from the scene's own first frame; on the timeline
// (a clip's `from`, `until`) it counts from the film's first frame. Fractional frames are fine.

/** A moment: a frame number, or a spoken word or phrase (its start). */
export type At = number | Cue;

/** A spoken word or phrase: when it starts and ends, in frames. */
export interface Cue {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export const frameOf = (at: At): number => (typeof at === "number" ? at : at.start);
export const after = (at: At, frames: number): number => frameOf(at) + frames;
export const before = (at: At, frames: number): number => frameOf(at) - frames;

export const isCue = (v: unknown): v is Cue =>
  typeof v === "object" && v !== null && "start" in v && "end" in v && "text" in v &&
  typeof v.start === "number" && typeof v.end === "number" && typeof v.text === "string";

export const isAt = (v: unknown): v is At => (typeof v === "number" && Number.isFinite(v)) || isCue(v);
