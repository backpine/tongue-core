// A render worker owns exactly one job and one device context. Nothing can switch
// drivers while a frame is live. Only progress and compressed output leave the worker.
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { FilmComposer, loadAssets } from "@tongue-core/engine";
import { loadPlan, Stopwatch } from "@tongue-core/sdk/renderer";
import type { VideoDevice } from "./device.ts";
import { backends, outputIssue } from "../backends/definitions.ts";
import { frameSize } from "../gpu/output.ts";
import { openDevice } from "../gpu/device.ts";
import { openSoftware } from "../cpu/device.ts";
import { Job, MAX_SURFACE_MIB, prefix, type Report, type Result } from "./protocol.ts";

const report = (event: Report) => console.log(prefix + JSON.stringify(event));

async function execute(job: Job, device: VideoDevice): Promise<Result> {
  const clock = new Stopwatch();
  if (job.kind !== "export") {
    const pixels = device.preview(job);
    if (pixels) await Bun.write(job.out, pixels);
    return { metrics: device.metrics(), stages: clock.take() };
  }
  const plan = await loadPlan(job.source, job.assetsDir);
  if (plan.fps !== job.fps || job.from < 0 || job.to > plan.length || job.from >= job.to) throw new Error("Invalid render range");
  const assets = await loadAssets(plan.assets, path => Bun.file(join(job.assetsDir, path)).bytes(), { audio: false });
  const session = device.start(job, assets);
  const renderer = new FilmComposer(plan, assets, session);
  for (let frame = job.from; frame < job.to; frame++) {
    let at = performance.now();
    const drawing = renderer.displayList(frame, { scale: job.scale });
    at = clock.lap("compose", at);
    session.beginFrame(drawing.images);
    const list = renderer.upload(drawing);
    at = clock.lap("upload", at);
    session.render(list);
    at = clock.lap("raster", at);
    session.encode();
    clock.lap("encode", at);
    const frames = frame + 1 - job.from;
    if (frames % 15 === 0 || frame === job.to - 1) report({ kind: "progress", frames });
  }
  const at = performance.now();
  session.finish();
  clock.lap("finish", at);
  const stages = clock.take();
  return { metrics: device.metrics(), stages: { ...stages, decode: session.decodeMs, upload: Math.max(0, stages.upload - session.decodeMs) } };
}

const run = Effect.gen(function* () {
  const job = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Job))(process.argv[2]);
  const bin = process.argv[3] ?? (import.meta.file.endsWith(".ts")
    ? join(import.meta.dir, "../../../renderer-" + job.backend + "/target/bin") : undefined);
  if (!bin) return yield* Effect.fail(new Error("Missing backend path"));
  if (job.kind === "export") {
    if (job.appleH264Bps !== undefined && (job.backend !== "apple" || job.codec !== "h264" || job.qp !== 0))
      return yield* Effect.fail(new Error("Average bitrate requires Apple H.264"));
    const definition = backends[job.backend];
    const issue = outputIssue(definition, job, job.fps, job.codec, 1);
    if (issue || (job.raster === "gpu") !== (definition.kind === "gpu"))
      return yield* Effect.fail(new Error(issue?.message ?? "Wrong raster for device"));
  }
  const validSize = job.kind === "export" || (job.backend !== "cpu" ? frameSize(job.width, job.height)
    : job.width >= 2 && job.height >= 2 && job.width <= 4096 && job.height <= 2304);
  if (!validSize || job.budgetMiB < 1 || job.budgetMiB > MAX_SURFACE_MIB)
    return yield* Effect.fail(new Error("Invalid device limits"));
  const result = yield* Effect.acquireUseRelease(
    Effect.tryPromise(async () => job.backend === "cpu" ? openSoftware(job, bin) : openDevice(job, bin)),
    device => Effect.tryPromise(() => execute(job, device)),
    device => Effect.sync(() => device.close()),
  );
  report({ kind: "done", result });
});
await Effect.runPromise(run);
