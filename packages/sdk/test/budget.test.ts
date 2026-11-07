import { describe, expect, test } from "bun:test";
import { availableMemory, budget, perWorker, videoSize, type BudgetInput } from "../src/render/budget.ts";

// How many workers a render runs: one per physical core, fewer when memory is short.

const hd = { width: 1920, height: 1080 };
const screen = { width: 3024, height: 1964 };
const base: BudgetInput = { requested: undefined, most: Infinity, segments: 200, frame: hd, videos: [screen, hd], available: 24_000, cores: 16 };

describe("budget", () => {
  test("a worker's estimate covers what the bench measured at 1080p with a 3K screen and a camera", () => {
    // Peaks per worker at 8 workers (docs/render-performance.md): about 550 MB of worker, 530 of
    // decoders and 250 of encoder.
    expect(perWorker(hd, [screen, hd])).toBeGreaterThan(1330);
    expect(perWorker(hd, [screen, hd])).toBeLessThan(2000);
    // Only the two largest videos count: a worker decodes at most two at once.
    expect(perWorker(hd, [screen, hd, hd, hd])).toBe(perWorker(hd, [screen, hd]));
    expect(perWorker(hd, [])).toBeLessThan(perWorker(hd, [hd]));
  });

  test("one worker per physical core when there is memory for them", () => {
    expect(budget(base)).toMatchObject({ workers: 8, limit: "cores" });
    expect(budget({ ...base, available: null })).toMatchObject({ workers: 8, limit: "cores" });
  });

  test("fewer workers when memory is short, never none", () => {
    const short = budget({ ...base, available: 6_000 });
    expect(short.limit).toBe("memory");
    expect(short.workers).toBe(Math.floor((6_000 * 0.8) / short.perWorker));
    expect(budget({ ...base, available: 100 })).toMatchObject({ workers: 1, limit: "memory" });
  });

  test("workers asked for are used as asked, within the raster's limit and the segments", () => {
    expect(budget({ ...base, requested: 12, available: 2_000 })).toMatchObject({ workers: 12, limit: "requested" });
    expect(budget({ ...base, requested: 12, most: 4 })).toMatchObject({ workers: 4 });
    expect(budget({ ...base, segments: 3 })).toMatchObject({ workers: 3, limit: "segments" });
  });

  test("a video's size comes from its imported facts; anything else isn't one", () => {
    expect(videoSize('{"width":3024,"height":1964,"fps":30,"frames":1200}')).toEqual({ width: 3024, height: 1964 });
    expect(videoSize('{"width":"3024","height":1964}')).toBeNull();
    expect(videoSize("[]")).toBeNull();
    expect(videoSize("")).toBeNull();
  });

  test("the machine's available memory is known here", () => {
    expect(availableMemory()).toBeGreaterThan(0);
  });
});
