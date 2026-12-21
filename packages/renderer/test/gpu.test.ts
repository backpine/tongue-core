import { expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { TongueServices, type VideoOptions } from "@tongue-core/sdk";
import { proxySize } from "../src/video/prepare.ts";
import { planExport } from "../src/video/profile.ts";
import { Job, type Metrics, type PreviewJob } from "../src/video/protocol.ts";
import { checkResult, supervise } from "../src/video/run.ts";
import { noTimes } from "@tongue-core/sdk/renderer";

const timeline = { width: 1920, height: 1080, fps: 30, length: 97 };
const probe: PreviewJob = { backend: "amd", kind: "probe", device: "/dev/dri/renderD130", codec: "h264", width: 320, height: 180, file: "in",
  out: "out", protocol: 1, alpha: false, frame: 0, segment: 120, budgetMiB: 256 };
const metrics: Metrics = { device: probe.device, driver: "test", decoded: 1, encoded: 1, retainedSurfaces: 0, peakSurfaces: 8,
  surfaces: 8, hostFrames: 0, imports: 4, waits: 2, peakSurfaceKiB: 500, peakVramKiB: 900, peakGttKiB: 800, maxRssKiB: 2000,
  alphaFrames: 0, seeks: 0, hits: 0, holds: 0, skipped: 0, starts: 1 };

test("closed pieces cover every requested frame once, including ranges shorter than the pool", () => {
  for (let count = 1; count < 90; count++) {
    const plan = Effect.runSync(planExport(timeline, { from: 3, to: count + 3, workers: 4, encoder: "vaapi-hevc" }, 8192, "amd"));
    expect(plan.workers).toBe(Math.min(count, 4));
    expect(plan.codec).toBe("hevc");
    expect(plan.pieces.flatMap(p => Array.from({ length: p.to - p.from }, (_, i) => i + p.from)))
      .toEqual(Array.from({ length: count }, (_, i) => i + 3));
  }
});

test("unqualified requests fail before a worker can start", () => {
  const bad: VideoOptions[] = [{ from: -1 }, { to: 98 }, { from: 4.5 }, { workers: 5 }, { workers: 0 }, { raster: "native" },
    { scale: 0 }, { scale: 0.1, encoder: "vaapi-hevc" }, { settings: { qp: 52 } }, { settings: { crf: 0 } },
    { encoder: "vaapi-h264-cpuconv" }, { audioBitrate: "48k" }, { segment: { min: 3, max: 4 } }];
  for (const options of bad) expect(Effect.runSync(Effect.result(planExport(timeline, options, null, "amd")))._tag).toBe("Failure");
  expect(Effect.runSync(Effect.result(planExport(timeline, { workers: 4 }, 1024, "amd")))._tag).toBe("Failure");
  expect(Effect.runSync(Effect.result(planExport({ ...timeline, fps: 48 }, {}, null, "amd")))._tag).toBe("Failure");
  expect(Schema.is(Job)({ ...probe, protocol: 2 })).toBe(false);
});

test("qualification rejects incorrect devices, bypasses, host transfers, incomplete output and leaks", () => {
  const result = { metrics, stages: noTimes() };
  expect(checkResult(probe, result)).toBeUndefined();
  const faults: Partial<Metrics>[] = [{ driver: "" }, { device: "other" }, { encoded: 2 }, { decoded: 0 }, { hostFrames: 1 },
    { retainedSurfaces: 1 }, { imports: 0 }, { peakSurfaceKiB: 256 * 1024 + 1 }];
  for (const fault of faults) expect(checkResult(probe, { ...result, metrics: { ...metrics, ...fault } })).toBeDefined();
  expect(checkResult({ ...probe, kind: "poster" }, { ...result, metrics: { ...metrics, hostFrames: 1, encoded: 0 } })).toBeUndefined();
});

test("proxy sizing leaves space for packed alpha and respects the hardware minimum", () => {
  expect(proxySize({ width: 1080, height: 1080, fps: 30, alpha: "vp9" })).toEqual({ width: 1072, height: 1072 });
  expect(proxySize({ width: 160, height: 90, fps: 30 })).toEqual({ width: 240, height: 136 });
  expect(proxySize({ width: 2, height: 1024, fps: 30 })).toBeUndefined();
});

test("supervision bounds diagnostics, terminates stalled workers and rejects broken protocols", () =>
  Effect.runPromise(Effect.gen(function* () {
    const run = (code: string, timeout = 5000) => supervise(probe,
      ChildProcess.make(process.execPath, ["-e", code], { forceKillAfter: "1 second" }), timeout).pipe(Effect.flip);
    const crash = yield* run('console.error("x".repeat(100000) + "crash"); process.exit(42)');
    expect(crash.message).toContain("42");
    expect(crash.message).toContain("crash");
    expect(crash.message.length).toBeLessThan(3200);
    const hang = yield* run('setInterval(() => console.log("noise"), 10)', 200);
    expect(hang.message).toContain("No progress");
    const invalid = yield* run('console.log(\'tongue-video {"kind":"progress","frames":2}\')');
    expect(invalid.message).toContain("Invalid Video worker progress");
    const flood = yield* run('process.stdout.write("x".repeat(2000000))');
    expect(flood.message).toContain("Oversized worker message");
  }).pipe(Effect.provide(TongueServices.layer))), 15000);

test("hardware decode requires affirmative evidence even for native previews", () => {
  const strict = { ...probe, hardwareDecode: true };
  for (const changes of [{}, { softwareVideoFrames: 1 }, { softwareVideoFrames: 0, videoUploads: [{ reason: "software", frames: 1 }] }])
    expect(checkResult(strict, { metrics: { ...metrics, ...changes }, stages: noTimes() })).toBeDefined();
  expect(checkResult(strict, { metrics: { ...metrics, softwareVideoFrames: 0, videoUploads: [] }, stages: noTimes() })).toBeUndefined();
});
