import type { Segment } from "./protocol.ts";

// Who draws which frames. Each worker starts with one contiguous run of the segments and draws them
// in order, so its video decoders read straight through a clip instead of seeking at every segment,
// and its encoder takes the whole run as one piece. A worker whose run is done takes the later half
// of what is left of the longest run (work stealing): every worker stays busy to the end, and each
// still draws contiguous frames, with one jump per steal. Plain TypeScript, called by the
// coordinator as workers ask for work.

export class Runs {
  private readonly runs: ReadonlyArray<Array<Segment>>;

  /** `segments`, contiguous and in order, split into `workers` runs of (nearly) as many frames each. */
  constructor(
    segments: ReadonlyArray<Segment>,
    workers: number,
    private readonly allowSteal = true,
  ) {
    const runs = Array.from({ length: Math.max(1, workers) }, (): Array<Segment> => []);
    const start = segments[0]?.from ?? 0;
    const frames = Math.max(1, (segments.at(-1)?.to ?? start) - start);
    for (const s of segments)
      runs[Math.min(runs.length - 1, Math.floor(((s.from - start) * runs.length) / frames))]?.push(s);
    this.runs = runs;
  }

  /** The next segment for `worker` to draw, or null once every segment has been handed out. */
  next(worker: number): Segment | null {
    const own = this.runs[worker];
    if (!own) return null;
    if (own.length === 0 && this.allowSteal) {
      const longest = this.longest();
      if (!longest) return null;
      own.push(...longest.splice(Math.floor(longest.length / 2)));
    }
    return own.shift() ?? null;
  }

  /** The run with the most frames left, if any are. */
  private longest(): Array<Segment> | null {
    let best: Array<Segment> | null = null;
    let most = 0;
    for (const run of this.runs) {
      const left = run.reduce((sum, s) => sum + s.to - s.from, 0);
      if (left > most) [best, most] = [run, left];
    }
    return best;
  }
}

// Exact, disjoint ranges ensure a continuous bitstream per GPU worker.
// Short segments inside each range preserve progress and cancellation.
export function contiguousRuns(from: number, to: number, workers: number, max: number): Segment[] {
  const segments: Segment[] = [];
  const step = Math.max(1, Math.floor(max));
  for (let i = 0; i < workers; i++) {
    const start = from + Math.ceil((i * (to - from)) / workers);
    const end = from + Math.ceil(((i + 1) * (to - from)) / workers);
    for (let f = start; f < end; f += step) {
      segments.push({ id: segments.length, from: f, to: Math.min(end, f + step) });
    }
  }
  return segments;
}
