// The CPU backend's own binaries: real codec probes, malformed input, worker recovery and the
// qualification cache. Runs on Linux x64 against packages/renderer-cpu/target/bin.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { TongueServices } from "@tongue-core/sdk";
import { cpuRenderer } from "../../renderer/src/cpu/provider.ts";
import { runWorker } from "../../renderer/src/video/run.ts";

test("two real codec probes, malformed input and fresh worker recovery", () =>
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
    const { metrics } = yield* read(join(import.meta.dir, "../../renderer/fixtures/probe.mp4"));
    expect(metrics.decoded).toBeGreaterThan(0);
    expect(metrics.retainedSurfaces).toBe(0);
    expect(metrics.imports).toBe(0);
    expect((yield* fs.readFile(out)).length).toBe(320 * 180 * 4);
  }).pipe(Effect.scoped, Effect.provide(TongueServices.layer))), 20000);

test("only successful, current qualifications are reusable and worker errors evict them", () =>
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
