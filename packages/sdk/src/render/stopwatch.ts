import type { Stage } from "./events.ts";

// A render worker's clock: milliseconds by stage, added up as it draws and reported when it is done.
// Plain TypeScript and two performance.now() calls a stage: cheap enough for the frame loop.

export type StageTimes = Record<Stage, number>;

export const noTimes = (): StageTimes => ({ decode: 0, compose: 0, upload: 0, raster: 0, encode: 0, finish: 0 });

export class Stopwatch {
  private times = noTimes();

  /** Adds the time since `since` to `stage`; returns now, the start of whatever comes next. */
  lap(stage: Stage, since: number): number {
    const now = performance.now();
    this.times[stage] += now - since;
    return now;
  }

  /** The times so far, and starts again from nothing. */
  take(): StageTimes {
    const out = this.times;
    this.times = noTimes();
    return out;
  }
}
