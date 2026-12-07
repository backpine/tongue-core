// What to render next, most urgent first. Pure functions of where the playhead is and what is
// already there, so every case is tested on its own.
//
//   paused     the frame on screen: a quick draft first when nothing of it is there yet (a jump),
//              then the sharp frame, then its neighbours (for stepping a frame at a time)
//   scrubbing  the playhead is being dragged: drafts only, so workers keep up with the hand; the
//              sharp frame follows once it settles
//   playing    the frames ahead of the clock, at the playback scale, as many as the playback
//              buffer holds (`playbackBuffer`): never more than the frame cache keeps

export interface Want {
  readonly frame: number;
  readonly scale: number;
}

export interface Scales {
  /** Frames on screen while paused. */
  readonly still: number;
  /** Frames while playing. */
  readonly play: number;
  /** The first answer to a jump: small enough to arrive at once. */
  readonly draft: number;
}

export interface Situation {
  readonly playhead: number;
  readonly playing: boolean;
  /** The playhead moved a moment ago (it is being dragged). */
  readonly moving: boolean;
  /** The first and last frames playback may reach (the film, or the range). */
  readonly first: number;
  readonly last: number;
  readonly fps: number;
  readonly scales: Scales;
  /** Frames from the playhead on to keep drawn while playing: the playback buffer's window. */
  readonly window: number;
  /** Source-frame interval during playback. */
  readonly step?: number;
  /** The best scale a frame is cached at, or null. */
  readonly cachedScale: (frame: number) => number | null;
  /** Whether a frame is being rendered at a scale (or better). */
  readonly rendering: (frame: number, scale: number) => boolean;
  /** Whether everything a frame needs is loaded. */
  readonly ready: (frame: number) => boolean;
}

/** The frames to render, most urgent first; frames already there, on their way, or not ready to
 *  draw are left out. */
export function wantedFrames(s: Situation): ReadonlyArray<Want> {
  const out: Array<Want> = [];
  const want = (frame: number, scale: number) => {
    if (frame < s.first || frame > s.last || !s.ready(frame)) return;
    const cached = s.cachedScale(frame);
    if ((cached !== null && cached >= scale) || s.rendering(frame, scale)) return;
    out.push({ frame, scale });
  };
  if (s.playing) {
    const step = s.step ?? 1;
    const count = startBuffer(s.playhead, s.last, s.window, step);
    for (let i = 0; i < count; i++) want(Math.min(s.last, s.playhead + i * step), s.scales.play);
    return out;
  }
  if (s.cachedScale(s.playhead) === null && !s.rendering(s.playhead, s.scales.draft)) want(s.playhead, s.scales.draft);
  if (s.moving) return out;
  want(s.playhead, s.scales.still);
  for (const step of [1, -1, 2]) want(s.playhead + step, s.scales.still);
  return out;
}

/** How many frames from the playhead on are cached at `scale` or better, without a gap. */
export function bufferedAhead(cachedScale: (frame: number) => number | null, playhead: number, last: number, scale: number, step = 1): number {
  let n = 0;
  for (let f = playhead; f <= last; f = Math.min(last, f + step)) {
    const c = cachedScale(f);
    if (c === null || c < scale) break;
    n++;
    if (f === last) break;
  }
  return n;
}

/** How playback buffers: the frames kept drawn from the playhead on, and how many of them must be
 *  there before it starts (or starts again after waiting). */
export interface PlaybackBuffer {
  readonly window: number;
  readonly start: number;
}

/**
 * The playback buffer for `seconds` of frames ahead at `fps`, when the frame cache holds `capacity`
 * frames at the playback scale. Never more than the cache keeps: a window past it would have its last
 * frames evicted as they are drawn and drawn again, and playback waiting for them would never start.
 * Starting takes a second of frames, or the whole window when that is less.
 */
export function playbackBuffer(fps: number, seconds: number, capacity: number): PlaybackBuffer {
  const kept = Math.max(1, Math.min(Math.round(fps * seconds) + 1, capacity));
  return { window: kept, start: Math.min(Math.round(fps), kept) };
}

/** Frames needed before playback starts from `playhead`: the buffer's `start`, or what is left of the film. */
export const startBuffer = (playhead: number, last: number, start: number, step = 1): number => Math.max(1, Math.min(start, Math.ceil((last - playhead) / step) + 1));

export const MIN_PLAYBACK_RATE = 0.5;
export const MAX_PLAYBACK_RATE = 4;
export const normalPlaybackRate = (rate: number): number => Number.isFinite(rate)
  ? Math.max(MIN_PLAYBACK_RATE, Math.min(MAX_PLAYBACK_RATE, Math.round(rate * 10) / 10)) : 1;

/** Keep compositor throughput near the film's normal rate as the clock traverses more source frames. */
export const playbackStep = (rate: number): number => Math.max(1, Math.round(rate));

/** The playhead after `elapsed` seconds of playback that started at `from`. */
export const clockFrame = (from: number, elapsed: number, fps: number): number => from + Math.floor(elapsed * fps + 1e-6);

export const clampFrame = (frame: number, first: number, last: number): number => Math.max(first, Math.min(last, Math.round(frame)));
