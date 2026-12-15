import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { TongueServices, type VideoOptions } from "@tongue-core/sdk";
import { cpuRenderer } from "../src/cpu/provider.ts";
import { planExport } from "../src/video/profile.ts";
import { runWorker } from "../src/video/run.ts";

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

const built = existsSync(join(import.meta.dir, "../../renderer-cpu/target/bin/cpu.sha256"));
test.skipIf(!built)("two real codec probes, malformed input and fresh worker recovery", () =>
  Effect.runPromise(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const cpu = yield* cpuRenderer(dir);
    expect(cpu.native).toBe(true);
    expect(cpu.gpuVideo).toBe(false);
    const broken = join(dir, "broken.mp4");
    yield* fs.writeFile(broken, new Uint8Array(18));
    const out = join(dir, "frame.rgba");
    const read = (file: string) => runWorker({ backend: "cpu", protocol: 1, kind: "poster", file, out,
      width: 320, height: 180, codec: "h264", frame: 0, alpha: false, segment: 120, device: "cpu", budgetMiB: 256 });
    expect((yield* Effect.result(read(broken)))._tag).toBe("Failure");
    expect(yield* fs.exists(out)).toBe(false);
    const { metrics } = yield* read(join(import.meta.dir, "../fixtures/probe.mp4"));
    expect(metrics.decoded).toBeGreaterThan(0);
    expect(metrics.retainedSurfaces).toBe(0);
    expect(metrics.imports).toBe(0);
    expect((yield* fs.readFile(out)).length).toBe(320 * 180 * 4);
  }).pipe(Effect.scoped, Effect.provide(TongueServices.layer))), 20000);

test.skipIf(!built)("only successful, current qualifications are reusable and worker errors evict them", () =>
  Effect.runPromise(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const file = join(dir, "qualification/cpu-cpu.probe");
    const cpu = yield* cpuRenderer(dir);
    expect(cpu.qualification).toBe("fresh");
    if (!(yield* fs.exists(file))) return; // Custom library paths always qualify.
    expect((yield* cpuRenderer(dir)).qualification).toBe("cached");
    expect((yield* cpuRenderer(dir, true)).qualification).toBe("fresh");
    for (const invalid of ["{", '{"key":"old","time":0,"driver":"stale"}']) {
      yield* fs.writeFileString(file, invalid);
      expect((yield* cpuRenderer(dir)).qualification).toBe("fresh");
    }
    if (!cpu.preparation) throw new Error("Missing CPU preparation");
    const failed = yield* Effect.result(cpu.preparation.poster(join(dir, "missing"), 0, 320, 180));
    expect(failed._tag).toBe("Failure");
    expect(yield* fs.exists(file)).toBe(false);
    expect((yield* cpuRenderer(dir)).qualification).toBe("fresh");
    const unwritable = join(dir, "file");
    yield* fs.writeFileString(unwritable, "");
    expect((yield* cpuRenderer(unwritable)).qualification).toBe("fresh");
  }).pipe(Effect.scoped, Effect.provide(TongueServices.layer))), 20000);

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
