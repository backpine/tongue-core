import type { TimelineClip, TimelineRow, TimelineTransition } from "./model.ts";
import { clipsIn, transitionsIn } from "./model.ts";
import type { FrameWindow } from "./view.ts";

// What a row draws at a zoom. A clip a few pixels wide is a sliver, and an hour of a thousand
// slivers is a thousand elements for the browser to restyle on every zoom step; so clips narrower
// than MIN_CLIP_PX join their narrow neighbours in runs, one element each, and transitions that
// narrow aren't drawn. A selected clip always stands on its own, so it can show as selected. The
// zoom is taken by octave (the power of two at or below it), so what a row draws changes only when
// the zoom crosses one.

/** Narrower than this, a clip is part of a run. */
export const MIN_CLIP_PX = 4;

export type RowItem =
  | { readonly kind: "clip"; readonly clip: TimelineClip }
  /** Neighbouring narrow clips, drawn as one: frames [start, end), the clips in order. */
  | { readonly kind: "run"; readonly start: number; readonly end: number; readonly clips: ReadonlyArray<TimelineClip> };

/** The zoom's octave: the power of two at or below it. */
export const octaveOf = (pxPerFrame: number): number => 2 ** Math.floor(Math.log2(pxPerFrame));

/** A row's items in a window at a zoom octave. Runs join clips less than a pixel apart. */
export function rowItems(row: TimelineRow, window: FrameWindow, octave: number, selected: ReadonlySet<string>): ReadonlyArray<RowItem> {
  const out: Array<RowItem> = [];
  let run: Array<TimelineClip> = [];
  const flush = () => {
    const first = run[0], last = run[run.length - 1];
    if (first && last) out.push({ kind: "run", start: first.start, end: last.end, clips: run });
    run = [];
  };
  for (const clip of clipsIn(row, window.from, window.to)) {
    if ((clip.end - clip.start) * octave >= MIN_CLIP_PX || selected.has(clip.id)) {
      flush();
      out.push({ kind: "clip", clip });
      continue;
    }
    const last = run[run.length - 1];
    if (last && (clip.start - last.end) * octave >= 1) flush();
    run.push(clip);
  }
  flush();
  return out;
}

/** The transitions a row draws in a window at a zoom octave: those wide enough to see. */
export const rowTransitions = (row: TimelineRow, window: FrameWindow, octave: number): ReadonlyArray<TimelineTransition> =>
  transitionsIn(row, window.from, window.to).filter((t) => (t.end - t.start) * octave >= MIN_CLIP_PX);

/** The clip of a run at a frame (the last that starts at or before it). */
export function clipInRun(clips: ReadonlyArray<TimelineClip>, frame: number): TimelineClip | null {
  let lo = 0, hi = clips.length - 1, found: TimelineClip | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = clips[mid];
    if (!c) break;
    if (c.start <= frame) { found = c; lo = mid + 1; }
    else hi = mid - 1;
  }
  return found;
}

/** Items equal when they draw the same: the same clips, the same runs. */
export function sameRowItems(a: ReadonlyArray<RowItem>, b: ReadonlyArray<RowItem>): boolean {
  return a.length === b.length && a.every((x, i) => {
    const y = b[i];
    if (!y || x.kind !== y.kind) return false;
    if (x.kind === "clip" && y.kind === "clip") return x.clip === y.clip;
    return x.kind === "run" && y.kind === "run" && x.start === y.start && x.end === y.end && x.clips.length === y.clips.length && x.clips[0] === y.clips[0];
  });
}
