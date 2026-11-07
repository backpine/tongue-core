import { describe, expect, test } from "bun:test";
import { planSegments, type Segment } from "../src/render/protocol.ts";
import { Runs } from "../src/render/runs.ts";

// Who draws what: contiguous runs, and idle workers taking over half of the longest run left.

const segmentsOf = (from: number, to: number, workers: number): ReadonlyArray<Segment> =>
  planSegments(from, to, workers, { min: 8, max: 15 }).map((s, id) => ({ id, ...s }));

/** Plays a render out: worker `w` takes `cost(segment)` time units per segment; returns each
 *  worker's segments in the order it drew them, and when the last worker finished. */
function simulate(segments: ReadonlyArray<Segment>, workers: number, cost: (s: Segment) => number) {
  const runs = new Runs(segments, workers);
  const drawn: Array<Array<Segment>> = Array.from({ length: workers }, () => []);
  const freeAt = Array.from({ length: workers }, () => 0);
  const active = new Set(drawn.keys());
  while (active.size > 0) {
    // The worker that finishes first asks next (ties: the lower index).
    const w = [...active].sort((a, b) => (freeAt[a] ?? 0) - (freeAt[b] ?? 0) || a - b)[0] ?? 0;
    const segment = runs.next(w);
    if (!segment) {
      active.delete(w);
      continue;
    }
    drawn[w]?.push(segment);
    freeAt[w] = (freeAt[w] ?? 0) + cost(segment);
  }
  return { drawn, end: Math.max(...freeAt) };
}

/** Contiguous stretches in a worker's segments: what it encodes as pieces. */
const stretches = (segments: ReadonlyArray<Segment>): number =>
  segments.filter((s, i) => i === 0 || segments[i - 1]?.to !== s.from).length;

describe("Runs", () => {
  test("hands out every segment exactly once", () => {
    for (const workers of [1, 2, 3, 8, 13]) {
      const segments = segmentsOf(0, 2234, workers);
      const { drawn } = simulate(segments, workers, (s) => s.to - s.from);
      expect(drawn.flat().map((s) => s.id).sort((a, b) => a - b)).toEqual(segments.map((s) => s.id));
    }
  });

  test("with even work, each worker draws its own run, taking over a segment at most at the end", () => {
    const { drawn, end } = simulate(segmentsOf(0, 2234, 8), 8, (s) => s.to - s.from);
    for (const segments of drawn) expect(stretches(segments)).toBeLessThanOrEqual(2);
    expect(end).toBeLessThanOrEqual(2234 / 8 + 15);
  });

  test("one worker draws the film in order, as one piece", () => {
    const segments = segmentsOf(100, 700, 1);
    const { drawn } = simulate(segments, 1, () => 1);
    expect(drawn[0]?.map((s) => s.id)).toEqual(segments.map((s) => s.id));
  });

  test("a slow stretch is shared out: work-stealing finishes close to an even split", () => {
    // Frames 600–1200 cost ten times the rest (the walkthrough among scenes).
    const segments = segmentsOf(0, 2400, 8);
    const cost = (s: Segment) => (s.from >= 600 && s.from < 1200 ? 10 : 1) * (s.to - s.from);
    const total = segments.reduce((sum, s) => sum + cost(s), 0);
    const { drawn, end } = simulate(segments, 8, cost);
    // Without stealing the workers holding the slow stretch would finish at about 4× the even split.
    expect(end).toBeLessThan((total / 8) * 1.15);
    // Each steal is a jump, and there are few of them.
    expect(drawn.map(stretches).reduce((a, b) => a + b, 0)).toBeLessThan(40);
  });

  test("more workers than segments: the extra ones get nothing", () => {
    const segments = segmentsOf(0, 20, 8);
    const runs = new Runs(segments, 8);
    const got = Array.from({ length: 8 }, (_, w) => runs.next(w)).filter((s) => s !== null);
    expect(got.length).toBe(segments.length);
  });
});
