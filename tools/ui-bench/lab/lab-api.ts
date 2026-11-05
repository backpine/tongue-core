// What the player lab page offers the checks that drive it (window.lab). Every measurement is
// taken inside the page, from the player's own events, so a round trip to the test never counts.

import type { Player } from "@tongue-core/ui/player";

export interface Measured {
  readonly ms: number;
}

export interface Loaded extends Measured {
  readonly frames: number;
  readonly width: number;
  readonly height: number;
}

export interface PlayStats {
  /** Distinct frames shown while playing. */
  readonly shown: number;
  /** Frames the clock passed without them being shown (gaps between shown frames). */
  readonly skipped: number;
  /** Times playback waited for frames after it started, and for how long in all. */
  readonly stalls: number;
  readonly stallMs: number;
  readonly seconds: number;
}

export interface ScrubStats {
  /** Frames shown per second while the playhead was dragged. */
  readonly shownPerSecond: number;
  /** Of those, the sharp ones (not drafts). */
  readonly sharpPerSecond: number;
}

export interface Lab {
  /** Loads a build; resolves when the first frame is on screen, exact. */
  load(build: string): Promise<Loaded>;
  /** Loads the same build read a file at a time (a file source, as from a Git commit), not by URL. */
  loadFiles(build: string): Promise<Loaded>;
  /** The paths the last loadFiles read, in order. */
  reads(): ReadonlyArray<string>;
  /** Resolves when every file of the build is loaded (ms since load was called). */
  ready(): Promise<Measured & { readonly files: number; readonly bytes: number; readonly failed: number }>;
  /** Stretches of the film ready to draw now. */
  ranges(): ReadonlyArray<{ readonly from: number; readonly to: number }>;
  /** SHA-256 of frames' RGBA at a scale. */
  hashes(frames: ReadonlyArray<number>, scale: number): Promise<ReadonlyArray<string>>;
  /** Jumps to each frame while paused, 200 ms apart; ms until each is on screen, exact. */
  seeks(frames: ReadonlyArray<number>): Promise<ReadonlyArray<number>>;
  /** Drags the playhead from one frame to another over `ms`. */
  scrub(from: number, to: number, ms: number): Promise<ScrubStats>;
  /** Plays from a frame for some seconds. */
  play(from: number, seconds: number): Promise<PlayStats>;
  /** SHA-256 of the soundtrack's samples (left, then right) between two frames, and how many. */
  mix(from: number, to: number): Promise<{ readonly hash: string; readonly samples: number; readonly peak: number }>;
  /** A preview `width` wide: ms and size. */
  preview(frame: number, width: number): Promise<Measured & { readonly width: number; readonly height: number }>;
  errors(): ReadonlyArray<string>;
  /** The player itself, for poking at while debugging. */
  readonly player: Player;
}

declare global {
  interface Window {
    lab?: Lab;
  }
}
