// What the timeline lab page offers the check that drives it (window.timelineLab). Measured in the
// page: React commits come from a Profiler around the timeline, frame costs from the browser.

export interface FrameCost {
  /** Script, style and layout for one step, measured synchronously (ms). */
  readonly p95: number;
  readonly max: number;
  /** Time between animation frames while it ran (ms). */
  readonly frameP95: number;
  readonly commits: number;
  readonly steps: number;
}

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface TimelineLab {
  /** Mounts the timeline for a film.json; ms until its rows are on screen, the film's clips, and
   *  the elements drawn for them (clips, runs, transitions). */
  load(url: string): Promise<{ readonly ms: number; readonly clips: number; readonly drawn: number; readonly rows: number }>;
  /** Plays (the playhead advances a frame per animation frame) for `frames` frames. */
  play(frames: number, follow: boolean): Promise<{ readonly commits: number; readonly frames: number; readonly scrolled: boolean }>;
  /** Ctrl+wheel zoom steps at a point of the viewport. */
  zoom(steps: number, deltaY: number, anchorX: number): Promise<FrameCost & { readonly anchorDrift: number }>;
  /** Scrolls by `dx` pixels a frame. */
  pan(steps: number, dx: number): Promise<FrameCost>;
  /** Where things are on the page (for the check's real pointer): the nth clip in sight, the
   *  ruler's part in sight. */
  clipBox(index: number): Box | null;
  rulerBox(): Box | null;
  /** The commands sent since the last call, as text ("seek 120", "play"). */
  commands(): ReadonlyArray<string>;
  selection(): ReadonlyArray<string>;
  /** Mounted clips' ids, in DOM order. */
  mountedClips(): ReadonlyArray<string>;
  /** The clip at a point of the page. */
  clipIdAt(x: number, y: number): string | null;
  view(): { readonly pxPerFrame: number; readonly scroll: number; readonly width: number };
  errors(): ReadonlyArray<string>;
}

declare global {
  interface Window {
    timelineLab?: TimelineLab;
  }
}
