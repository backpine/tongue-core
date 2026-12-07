import { clampFrame, clockFrame, normalPlaybackRate, playbackStep } from "./schedule.ts";

// The playhead and the one clock that moves it. Pure: the time comes in with every call, so every
// case is tested without a browser.
//
//   paused     the playhead moves only when it is told to (seek)
//   buffering  asked to play, waiting for the frames ahead (and the soundtrack) to be there
//   playing    the clock moves the playhead; a frame that isn't there stops it (buffering again)
//
// Seeks are commands; where playback has got to is a report. A seek while playing restarts the
// clock from the new frame, so nothing the clock does ever turns into a seek.

export type PlayState = "paused" | "buffering" | "playing";

export interface TickInput {
  /** Seconds, from whichever clock the player keeps time with. */
  readonly now: number;
  /** Clock lead needed to schedule the first audio samples. */
  readonly startDelay?: number;
  readonly first: number;
  readonly last: number;
  /** Whether a frame can be shown now. */
  readonly showable: (frame: number) => boolean;
  /** Whether enough is there to start playing from a frame (frames ahead, the soundtrack). */
  readonly canStart: (frame: number) => boolean;
}

export interface TickResult {
  readonly frame: number;
  /** Playback (re)started this tick, from `frame` at `now`: start the soundtrack there. */
  readonly started: boolean;
  /** Playback stopped this tick (it waits, or it ended): stop the soundtrack. */
  readonly stopped: boolean;
  /** It reached the last frame. */
  readonly ended: boolean;
}

export class Transport {
  private current: PlayState = "paused";
  private head = 0;
  private rate = 1;
  /** Where the clock started: frame `frame` at time `time`. */
  private anchor: { readonly frame: number; readonly time: number } | null = null;

  constructor(private readonly fps: number, rate = 1) { this.rate = normalPlaybackRate(rate); }

  get state(): PlayState {
    return this.current;
  }

  get playhead(): number {
    return this.head;
  }

  get playbackRate(): number { return this.rate; }
  get step(): number { return playbackStep(this.rate); }

  /** Restart from the current frame so a change in rate never advances an old clock. */
  setPlaybackRate(rate: number): boolean {
    const next = normalPlaybackRate(rate);
    if (this.rate === next) return false;
    this.rate = next;
    if (this.current === "playing") {
      this.current = "buffering";
      this.anchor = null;
    }
    return true;
  }

  /** Moves the playhead. While playing, the clock restarts from there (after buffering, if need be). */
  seek(frame: number, first: number, last: number): void {
    this.head = clampFrame(frame, first, last);
    if (this.current !== "paused") {
      this.current = "buffering";
      this.anchor = null;
    }
  }

  /** Plays from the playhead (from the start when it is at the end). */
  play(first: number, last: number): void {
    if (this.current !== "paused") return;
    if (this.head >= last) this.head = first;
    this.current = "buffering";
  }

  pause(): void {
    this.current = "paused";
    this.anchor = null;
  }

  tick(input: TickInput): TickResult {
    const result = (started: boolean, stopped: boolean, ended: boolean): TickResult => ({ frame: this.head, started, stopped, ended });
    if (this.current === "paused") return result(false, false, false);
    if (this.current === "buffering") {
      if (!input.canStart(this.head)) return result(false, false, false);
      this.current = "playing";
      this.anchor = { frame: this.head, time: input.now + (input.startDelay ?? 0) };
      return result(true, false, false);
    }
    const anchor = this.anchor ?? { frame: this.head, time: input.now };
    const reached = clockFrame(anchor.frame, Math.max(0, input.now - anchor.time), this.fps * this.rate);
    const frame = reached >= input.last ? input.last : anchor.frame + Math.floor((reached - anchor.frame) / this.step) * this.step;
    if (!input.showable(frame)) {
      // The frame the clock reached isn't there: wait at it, with the last one still on screen.
      this.head = frame;
      this.current = "buffering";
      this.anchor = null;
      return result(false, true, false);
    }
    this.head = frame;
    if (reached > input.last) {
      this.pause();
      return result(false, true, true);
    }
    return result(false, false, false);
  }
}
