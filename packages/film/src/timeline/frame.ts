import { easeOf } from "../motion/ease.ts";
import { clamp } from "../motion/math.ts";
import type { ClipPlan, FilmPlan, TrackPlan, TransitionPlan } from "./types.ts";

// Where things are at a given film frame: which clip each track shows (or which two, during a
// transition), how far into each clip that is, and which moment of a media file plays.

export type TrackState =
  | { readonly kind: "empty" }
  | {
      readonly kind: "clip";
      readonly clip: ClipPlan;
      /** Frames since the clip started. */
      readonly local: number;
    }
  | {
      readonly kind: "transition";
      readonly transition: TransitionPlan;
      readonly from: ClipPlan;
      readonly to: ClipPlan;
      /** The leaving clip's local frame (past its end) and the arriving clip's. */
      readonly fromLocal: number;
      readonly toLocal: number;
      /** Frames into the transition, and its eased progress 0 → 1. */
      readonly elapsed: number;
      readonly progress: number;
    };

/** What a track shows at `frame`. */
export function trackAt(track: TrackPlan, frame: number): TrackState {
  for (const t of track.transitions) {
    if (frame < t.start || frame >= t.end) continue;
    const from = track.clips.find((c) => c.id === t.from);
    const to = track.clips.find((c) => c.id === t.to);
    if (!from || !to) break;
    const elapsed = frame - t.start;
    return { kind: "transition", transition: t, from, to, fromLocal: frame - from.start, toLocal: frame - to.start, elapsed, progress: easeOf(t.ease)(clamp(elapsed / t.frames, 0, 1)) };
  }
  const clip = track.clips.find((c) => frame >= c.start && frame < c.end);
  return clip ? { kind: "clip", clip, local: frame - clip.start } : { kind: "empty" };
}

/** Every track's state at `frame`, bottom to top. */
export const tracksAt = (plan: FilmPlan, frame: number): ReadonlyArray<{ readonly track: TrackPlan; readonly state: TrackState }> =>
  plan.tracks.map((track) => ({ track, state: trackAt(track, frame) }));

/** What `sourceSeconds` reads of a media clip: a planned source, or film.json's clip. */
export interface MediaTiming {
  readonly kind: "video" | "audio";
  readonly in: number;
  readonly out: number;
  readonly speed: number;
  readonly reverse?: boolean;
  readonly freeze?: boolean;
}

/** Seconds into a media file at `local` frames into its clip: trim, speed, reverse and freeze applied. */
export function sourceSeconds(source: MediaTiming, local: number, fps: number): number {
  if (source.kind === "video" && source.freeze === true) return source.in;
  const played = (local / fps) * source.speed;
  const reverse = source.kind === "video" && source.reverse === true;
  return clamp(reverse ? source.out - played : source.in + played, source.in, source.out);
}

/** Every clip of the film, with its track. */
export const allClips = (plan: FilmPlan): ReadonlyArray<ClipPlan> => plan.tracks.flatMap((t) => t.clips);
