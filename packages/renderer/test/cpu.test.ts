import { expect, test } from "bun:test";
import { Effect } from "effect";
import type { VideoOptions } from "@tongue-core/sdk";
import { planExport } from "../src/video/profile.ts";

const film = { width: 854, height: 480, length: 41, fps: 24 };

test("software pieces preserve the audio clock and cover the requested trim", () => {
  const plan = Effect.runSync(planExport(film, {
    raster: "wasm", encoder: "x265", workers: 3, from: 3, to: 20,
    settings: { crf: 12, preset: "fast", gop: 24, threads: 1 },
  }, 8192, "cpu"));
  expect(plan.encoder).toBe("x265 fast crf 12");
  expect(plan.fps).toBe(24);
  expect(plan.raster).toBe("wasm");
  expect(plan.pieces).toEqual([{ from: 3, to: 8 }, { from: 8, to: 14 }, { from: 14, to: 20 }]);
});

test("software rejects hardware flags, invalid clocks, unsafe sizes and insufficient memory", () => {
  const invalid: VideoOptions[] = [{ encoder: "vaapi-hevc" }, { raster: "gpu" }, { settings: { qp: 15 } },
    { settings: { crf: 54 } }, { settings: { preset: "unknown" } }, { settings: { gop: -1 } },
    { settings: { threads: 0 } }, { workers: 17 }];
  for (const options of invalid)
    expect(Effect.runSync(Effect.result(planExport(film, options, null, "cpu")))._tag).toBe("Failure");
  for (const change of [{ width: 6000 }, { fps: 29 }, { fps: 0 }, { fps: 200 }])
    expect(Effect.runSync(Effect.result(planExport({ ...film, ...change }, {}, null, "cpu")))._tag).toBe("Failure");
  expect(Effect.runSync(Effect.result(planExport(film, {}, 400, "cpu")))._tag).toBe("Failure");
});

test("automatic scheduling accounts for duration, thread count, source geometry and memory", () => {
  const long = { ...film, width: 1920, height: 1080, length: 900 };
  const plan = (memory: number, inputs: number[], threads = 2) =>
    Effect.runSync(planExport(long, { settings: { threads } }, memory, "cpu", inputs, 16));
  expect(plan(16384, []).workers).toBe(4);
  expect(plan(16384, [], 8).workers).toBe(2);
  expect(plan(4096, [3840 * 2160, 3840 * 2160]).budget.limit).toBe("memory");
  expect(plan(4096, [3840 * 2160, 3840 * 2160]).workers).toBe(1);
  expect(Effect.runSync(planExport(film, {}, 8192, "cpu")).workers).toBe(1);
});

test("the packaging budget is checked before starting a long job", () => {
  const twoHours = { ...film, fps: 30, length: 216000 };
  expect(Effect.runSync(planExport(twoHours, {}, 8192, "cpu")).frames).toBe(216000);
  expect(Effect.runSync(Effect.isFailure(planExport({ ...twoHours, length: 216001 }, {}, 8192, "cpu")))).toBe(true);
  expect(Effect.runSync(Effect.isFailure(planExport({ ...twoHours, fps: 120, length: 864000 }, {}, 8192, "cpu")))).toBe(true);
});
