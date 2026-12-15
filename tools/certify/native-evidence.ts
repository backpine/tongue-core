import { dirname, join } from "node:path";
import { Effect, FileSystem, Schema } from "effect";
import { Metrics } from "../../packages/renderer/src/video/protocol.ts";
import { budgetMiB, cpuProfile, profile } from "../../packages/renderer/src/video/profile.ts";
import { SuiteError } from "./bundle.ts";
import type { Run } from "./run.ts";
import { dependencies } from "./validation.ts";

const row = Schema.Struct({
  id: Schema.String, sha256: Schema.String,
  profile: Schema.Struct({ device: Schema.Struct({
    provider: Schema.Literals([profile, cpuProfile]), node: Schema.String, workers: Schema.Array(Metrics),
  }) }),
});

// Check the independent trace as well as the worker reports. A completed MP4
// alone cannot establish which library was loaded or which render node was opened.
export const nativeEvidence = Effect.fn("certify.nativeEvidence")(function* (dir: string, run: typeof Run.Type, cpu = false) {
  const fs = yield* FileSystem.FileSystem;
  const trace = yield* fs.readFileString(join(dirname(dir), "process.trace"));
  const problems = dependencies(trace);
  const nodes = new Set(Array.from(trace.matchAll(/openat\([^\n]*?"(\/dev\/dri\/renderD\d+)", O_RDWR[^\n]*? = \d+/g), hit => hit[1]));
  if (cpu && nodes.size) problems.push("unexpected GPU access");
  for (const name of cpu ? ["libtongue_cpu.so", "libtongue_input.so", "libx264.so.164"] : ["libtongue_amd.so", "libgpu_raster.so", "libtongue_input.so", "radeonsi_drv_video.so"]) {
    if (!trace.includes("/" + name + '"')) problems.push("missing " + name);
  }
  if (problems.length) return yield* new SuiteError({ message: problems.join(", ") });
  const workers = [];
  for (const movie of run.results) {
    const evidence = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(row))(yield* fs.readFileString(join(dir, movie.id + ".json")));
    const d = evidence.profile.device;
    const count = movie.id === "parallel" ? 4 : movie.id === "curtain" ? 2 : 1;
    const invalid = cpu
      ? d.provider !== cpuProfile || d.node !== "cpu" || movie.raster !== "native" ||
        d.workers.some(w => w.hostFrames !== w.encoded || w.imports || w.peakSurfaces || !w.driver.startsWith("libx26"))
      : d.provider !== profile || !nodes.has(d.node) || movie.raster !== "gpu" ||
        d.workers.some(w => !w.imports || w.hostFrames || !w.peakSurfaces || !w.peakSurfaceKiB ||
          w.peakSurfaceKiB > budgetMiB * 1024 || !(w.peakVramKiB || w.peakGttKiB));
    if (invalid || evidence.id !== movie.id || evidence.sha256 !== movie.sha256 ||
        d.workers.length !== count || d.workers.reduce((n, w) => n + w.encoded, 0) !== movie.frames ||
        d.workers.some(w => w.device !== d.node || !w.driver || w.retainedSurfaces || !w.maxRssKiB || (w.starts && !w.decoded)))
      return yield* new SuiteError({ message: "Invalid device evidence for " + movie.id });
    if (["black", "white", "lens"].includes(movie.id) && !d.workers.some(w => w.alphaFrames))
      return yield* new SuiteError({ message: "No decoded alpha frames for " + movie.id });
    workers.push(...d.workers);
  }
  if (!cpu && new Set(workers.map(w => w.driver + w.device)).size !== 1)
    return yield* new SuiteError({ message: "Expected one qualified device throughout the run" });
  return { workers: workers.length, driver: [...new Set(workers.map(w => w.driver))].join(", "), device: workers[0]?.device,
    encoded: workers.reduce((n, w) => n + w.encoded, 0), decoded: workers.reduce((n, w) => n + w.decoded, 0),
    alphaFrames: workers.reduce((n, w) => n + w.alphaFrames, 0),
    hostFrames: workers.reduce((n, w) => n + w.hostFrames, 0), retainedSurfaces: workers.reduce((n, w) => n + w.retainedSurfaces, 0),
    peakSurfaceKiB: Math.max(...workers.map(w => w.peakSurfaceKiB)), maxRssKiB: Math.max(...workers.map(w => w.maxRssKiB)),
    peakVramKiB: Math.max(...workers.map(w => w.peakVramKiB)), peakGttKiB: Math.max(...workers.map(w => w.peakGttKiB)) };
});
