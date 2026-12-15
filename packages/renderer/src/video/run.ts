import { join } from "node:path";
import { Effect, Fiber, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { RenderFailure } from "@tongue-core/sdk";
import { type Job, prefix, Report, type Result } from "./protocol.ts";

const fail = (message: string) => new RenderFailure({ message });
const parse = Schema.decodeUnknownEffect(Schema.fromJsonString(Report));

export function checkResult(job: Job, { metrics: m }: Result) {
  if (m.device !== job.device || !m.driver || m.retainedSurfaces !== 0 || m.peakSurfaceKiB > job.budgetMiB * 1024)
    return fail("Device identity, release or surface budget check failed");
  if (job.backend === "cpu") {
    const expected = job.kind === "export" ? job.to - job.from : job.kind === "poster" ? 0 : job.kind === "probe" ? 1 : m.encoded;
    if ((job.kind !== "export" && !m.decoded) || (job.kind === "proxy" && !m.encoded) || m.imports || m.peakSurfaces || m.encoded !== expected || m.hostFrames !== (job.kind === "poster" ? 1 : expected))
      return fail("Incomplete software output");
    return undefined;
  }
  if (m.hostFrames !== (job.kind === "poster" ? 1 : 0)) return fail("Unexpected frame readback");
  if (!m.imports || !m.peakSurfaces || (job.kind !== "export" && !m.decoded)) return fail("Missing hardware activity");
  if (job.kind === "proxy" ? !m.encoded : m.encoded !== (job.kind === "export" ? job.to - job.from : job.kind === "poster" ? 0 : 1))
    return fail("Unexpected encoded frame count");
  return undefined;
}

export const runWorker = Effect.fn("NativeVideo.worker")(function* (job: Job, progress?: (frames: number) => Effect.Effect<void>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const handle = yield* spawner.spawn(ChildProcess.make(process.execPath, [
    join(import.meta.dir, import.meta.file.endsWith(".ts") ? "worker.ts" : "worker.js"), JSON.stringify(job),
  ], { forceKillAfter: "2 seconds" }));
  const stderr = yield* handle.stderr.pipe(Stream.decodeText(), Stream.mkString, Effect.forkScoped);
  const results: Result[] = [];
  let frames = 0;
  yield* handle.stdout.pipe(Stream.decodeText(), Stream.splitLines, Stream.runForEach(line => Effect.gen(function* () {
    if (!line.startsWith(prefix)) return;
    const event = yield* parse(line.slice(prefix.length));
    if (results.length) return yield* fail("Unexpected message after completion");
    if (event.kind === "done") {
      results.push(event.result);
      return;
    }
    if (job.kind !== "export" || event.frames <= frames || event.frames > job.to - job.from)
      return yield* fail("Invalid Video worker progress");
    frames = event.frames;
    if (progress) yield* progress(frames);
  })));
  const exit = yield* handle.exitCode;
  const log = yield* Fiber.join(stderr);
  const result = results[0];
  if (exit !== 0 || !result) return yield* fail("Video worker exited " + exit + " · " + log.trim().slice(-3000));
  if (job.kind === "export" && frames !== job.to - job.from) return yield* fail("Incomplete frame range");
  const error = checkResult(job, result);
  if (error) return yield* error;
  return result;
}, Effect.scoped, Effect.mapError(error => fail(error.message)));
