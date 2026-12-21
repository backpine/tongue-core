import { join } from "node:path";
import { Effect, Fiber, Schema, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { RenderFailure } from "@tongue-core/sdk";
import { backends } from "../backends/definitions.ts";
import { type Backend, type Job, prefix, Report, type Result } from "./protocol.ts";

const fail = (message: string) => new RenderFailure({ message });
const parse = Schema.decodeUnknownEffect(Schema.fromJsonString(Report));

export function checkResult(job: Job, { metrics: m }: Result) {
  if (m.device !== job.device || !m.driver || m.retainedSurfaces !== 0 || m.peakSurfaceKiB > job.budgetMiB * 1024)
    return fail("Device identity, release or surface budget check failed");
  if (job.hardwareDecode && (job.backend === "cpu" || m.softwareVideoFrames !== 0 || m.videoUploads?.length !== 0))
    return fail("Hardware decode required but software video processing was reported or unverified");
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

export const supervise = Effect.fn("NativeVideo.supervise")(function* (
  job: Job, command: ChildProcess.Command, idleMs: number, progress?: (frames: number) => Effect.Effect<void>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const handle = yield* spawner.spawn(command);
  const stderr = yield* handle.stderr.pipe(Stream.decodeText(),
    Stream.runFold(() => "", (tail, chunk) => (tail + chunk).slice(-3000)), Effect.forkScoped);
  let pending = 0;
  const results: Result[] = [];
  let frames = 0;
  const messages = handle.stdout.pipe(
    Stream.decodeText(),
    Stream.tap(chunk => {
      // Bound unterminated output from film code before splitting into lines.
      const first = chunk.indexOf("\n");
      const length = pending + (first < 0 ? chunk.length : first);
      pending = first < 0 ? length : chunk.length - chunk.lastIndexOf("\n") - 1;
      return length > 1048576 ? Effect.fail(fail("Oversized worker message")) : Effect.void;
    }),
    Stream.splitLines,
    Stream.filter(line => line.startsWith(prefix)),
    Stream.timeoutOrElse({ duration: idleMs, orElse: () => Stream.fail(fail("No progress from " + job.kind + " worker")) }),
  );
  yield* Stream.runForEach(messages, line => Effect.gen(function* () {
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
  }));
  const [exit, log] = yield* Effect.all([handle.exitCode, Fiber.join(stderr)]).pipe(Effect.timeout("10 seconds"));
  const result = results[0];
  if (exit !== 0 || !result) return yield* fail("Video worker exited " + exit + " · " + workerReason(log));
  if (job.kind === "export" && frames !== job.to - job.from) return yield* fail("Incomplete frame range");
  const error = checkResult(job, result);
  if (error) return yield* error;
  return result;
}, Effect.scoped, Effect.mapError(error => fail(error.message)));

// Bound the number of live device contexts across concurrent SDK calls.
// Acquire one permit per child, including previews and qualification probes.
const slots = new Map<Backend, Semaphore.Semaphore>();
function permits(backend: Backend) {
  const existing = slots.get(backend);
  if (existing) return existing;
  const created = Semaphore.makeUnsafe(backends[backend].maxWorkers);
  slots.set(backend, created);
  return created;
}
export const runWorker = Effect.fn("NativeVideo.worker")(function* (job: Job, progress?: (frames: number) => Effect.Effect<void>, bin?: string) {
  const command = ChildProcess.make(process.execPath, [
    join(import.meta.dir, import.meta.file.endsWith(".ts") ? "worker.ts" : "worker.js"), JSON.stringify(job), ...(bin ? [bin] : []),
  // Workers never read stdin. An open pipe there stalls bun.exe for 30 s on Windows.
  ], { forceKillAfter: "2 seconds", stdin: "ignore" });
  // Exports report every 15 frames. A proxy reports only after the entire input.
  const idleMs = job.kind === "proxy" ? 7200000 : job.kind === "export" ? 180000 : 60000;
  return yield* supervise(job, command, idleMs, progress).pipe(permits(job.backend).withPermits(1));
});

/** An uncaught error in the worker prints Bun's source excerpt and stack before its message.
 *  Report the last `error:` line, the innermost cause, or the whole tail when there is none. */
export function workerReason(log: string): string {
  const errors = log.split(/\r?\n/).filter(line => line.startsWith("error: ") && !line.includes("An error occurred in Effect."));
  return errors.at(-1)?.slice("error: ".length).trim() ?? log.trim();
}
