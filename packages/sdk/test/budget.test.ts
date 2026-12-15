import { describe, expect, test } from "bun:test";
import { cgroupMemory, availableMemory, budget, encoderFrames, perWorker, videoSize, type BudgetInput } from "../src/render/budget.ts";

// How many workers a render runs: one per physical core, fewer when memory is short.

const hd = { width: 1920, height: 1080 };
const screen = { width: 3024, height: 1964 };
const veryfast = encoderFrames("x264", "veryfast");
const base: BudgetInput = { requested: undefined, most: Infinity, segments: 200, frame: hd, videos: [screen, hd], encoder: veryfast, available: 24_000, cores: 16 };

describe("budget", () => {
  test("a worker's estimate covers what the bench measured at 1080p with a 3K screen and a camera", () => {
    // Peaks per worker at 8 workers (docs/render-performance.md): about 550 MB of worker, 530 of
    // decoders and 250 of encoder.
    expect(perWorker(hd, [screen, hd], veryfast)).toBeGreaterThan(1330);
    expect(perWorker(hd, [screen, hd], veryfast)).toBeLessThan(2000);
    // Only the two largest videos count: a worker decodes at most two at once.
    expect(perWorker(hd, [screen, hd, hd, hd], veryfast)).toBe(perWorker(hd, [screen, hd], veryfast));
    expect(perWorker(hd, [], veryfast)).toBeLessThan(perWorker(hd, [hd], veryfast));
  });

  test("slower x264 presets hold more frames; a GPU encoder few", () => {
    // veryslow's encoders measured 935 MB each at 1080p, veryfast's 250.
    const slow = perWorker(hd, [screen, hd], encoderFrames("x264", "veryslow")) - perWorker(hd, [screen, hd], veryfast);
    expect(slow).toBeGreaterThan(935 - 250 - 50);
    expect(encoderFrames("x264", "medium")).toBeLessThan(encoderFrames("x264", "veryslow"));
    expect(encoderFrames("x264", "made-up")).toBe(encoderFrames("x264", "veryslow"));
    expect(encoderFrames("vaapi-hevc", "veryfast")).toBeLessThan(veryfast);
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

test("cgroup v2 uses the tightest ancestor, clamps exhausted limits and tolerates missing controllers", () => {
  const files = new Map([
    ["/sys/fs/cgroup/memory.max", "max"],
    ["/sys/fs/cgroup/jobs/memory.max", "5368709120"],
    ["/sys/fs/cgroup/jobs/memory.current", "2147483648"],
    ["/sys/fs/cgroup/jobs/child/memory.max", "4294967296"],
    ["/sys/fs/cgroup/jobs/child/memory.current", "0"],
  ]);
  const remaining = (host: number) => cgroupMemory(host, "0::/jobs/child/leaf", file => {
    const value = files.get(file);
    if (!value) throw new Error("no controller");
    return value;
  });
  expect(remaining(8192)).toBe(3072);
  expect(remaining(1024)).toBe(1024);
  files.set("/sys/fs/cgroup/jobs/child/memory.current", "4294967297");
  expect(remaining(8192)).toBe(0);
});
