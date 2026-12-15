import { Effect, FileSystem, Schema } from "effect";
import { TongueServices } from "@tongue-core/sdk";
import { dependencies, pathProblems } from "./validation.ts";
import { SuiteError } from "./bundle.ts";

const counters = Schema.Struct({
  decoded: Schema.Int, encoded: Schema.Int, device: Schema.String, hostFrames: Schema.Int, retainedSurfaces: Schema.Int, fallback: Schema.Boolean,
});
export const audit = Effect.fn("certify.audit")(function* (trace: string, device?: string, frames?: number) {
  const fs = yield* FileSystem.FileSystem;
  const log = yield* fs.readFileString(trace);
  const evidence = device ? yield* Schema.decodeUnknownEffect(Schema.fromJsonString(counters))(yield* fs.readFileString(device)) : undefined;
  const issues = device ? pathProblems(log, evidence, frames ?? -1) : dependencies(log);
  if (issues.length) return yield* new SuiteError({ message: issues.join(", ") });
});
if (import.meta.main) {
  const [log, device, frames] = process.argv.slice(2);
  if (!log) throw new Error("Expected TRACE [DEVICE_JSON FRAMES]");
  await Effect.runPromise(audit(log, device, Number(frames)).pipe(Effect.provide(TongueServices.layer)));
}
