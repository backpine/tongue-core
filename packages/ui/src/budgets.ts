// The performance budgets every layer of the UI is built and measured against. The benchmark
// harness (tools/ui-bench) runs generated films (an hour with a thousand clips, ten minutes of
// footage) in headless Chrome and fails when one is exceeded. docs/ui.md explains each.

export interface Budgets {
  /** From load() to the first frame on screen, warm cache, local build. */
  readonly firstFrameMs: number;
  /** A jump anywhere while paused, to the frame on screen (assets already loaded): p95. */
  readonly seekP95Ms: number;
  /** Frames shown per second while scrubbing (dragging the playhead). */
  readonly scrubFps: number;
  /** Frames dropped per minute of playback at 1080p, 30 fps, render scale 0.5. */
  readonly droppedPerMinute: number;
  /** Frame time while panning and zooming a timeline of 1,000 clips: p95. */
  readonly timelineFrameP95Ms: number;
  /** React commits per playback frame (the playhead is drawn outside React). */
  readonly commitsPerPlaybackFrame: number;
  /** Bytes of rendered frames kept in memory. */
  readonly frameCacheBytes: number;
}

export const BUDGETS: Budgets = {
  firstFrameMs: 1000,
  seekP95Ms: 120,
  scrubFps: 20,
  droppedPerMinute: 30,
  timelineFrameP95Ms: 16.7,
  commitsPerPlaybackFrame: 0,
  frameCacheBytes: 256 * 1024 * 1024,
};
