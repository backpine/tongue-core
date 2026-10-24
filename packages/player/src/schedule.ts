// What the player asks its workers for, and when it can start playing. Pure functions of the
// playhead, so they are tested on their own.

export interface Want {
  readonly frame: number;
  readonly scale: number;
}

export interface PlayheadState {
  readonly playhead: number;
  readonly playing: boolean;
  /** The last frame playback may reach (the end of the film or of the range). */
  readonly last: number;
  readonly fps: number;
  readonly scale: number;
  /** Seconds of frames to keep rendered ahead while playing. */
  readonly ahead: number;
}

/** Frames wanted next, most urgent first: the playhead alone while paused, a stretch ahead while playing. */
export function wantedFrames(s: PlayheadState): ReadonlyArray<Want> {
  if (!s.playing) return [{ frame: s.playhead, scale: s.scale }];
  const end = Math.min(s.last, s.playhead + Math.round(s.fps * s.ahead));
  const out: Array<Want> = [];
  for (let f = s.playhead; f <= end; f++) out.push({ frame: f, scale: s.scale });
  return out;
}

/** Cached frames too far from the playhead to keep: more than a second behind or six ahead. */
export function staleFrames(cached: Iterable<number>, playhead: number, fps: number): ReadonlyArray<number> {
  const out: Array<number> = [];
  for (const f of cached) if (f < playhead - fps || f > playhead + fps * 6) out.push(f);
  return out;
}

/** How many frames from the playhead on are ready, without a gap. */
export function bufferedAhead(has: (frame: number) => boolean, playhead: number, last: number): number {
  let n = 0;
  while (playhead + n <= last && has(playhead + n)) n++;
  return n;
}

/** Frames needed before playback starts: about a second and a fifth, or what is left. */
export const startBuffer = (playhead: number, last: number, fps: number): number => Math.min(Math.round(fps * 1.2), last - playhead + 1);

/** The frame to show for the playhead: itself if ready, else the nearest earlier one (up to `back`). */
export function shownFrame(has: (frame: number) => boolean, playhead: number, back = 8): number | null {
  for (let k = 0; k < back; k++) if (has(playhead - k)) return playhead - k;
  return null;
}

/** The playhead after `elapsed` seconds of playback that started at `from`. */
export const clockFrame = (from: number, elapsed: number, fps: number): number => from + Math.floor(elapsed * fps + 1e-6);

export const clampFrame = (frame: number, first: number, last: number): number => Math.max(first, Math.min(last, Math.round(frame)));
