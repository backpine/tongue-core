import { Effect, FileSystem, Schema } from "effect";
import { join } from "node:path";
import { arch, cpus, platform, release } from "node:os";
import { TongueServices } from "@tongue-core/sdk";
import { readBundle, sha, SuiteError } from "./bundle.ts";
import { dependencies } from "./validation.ts";
import reference from "./reference.json";
import type { Run } from "./run.ts";

const job = Schema.Struct({
  ok: Schema.Literal(true), width: Schema.Int, height: Schema.Int, frames: Schema.Int, seconds: Schema.Number,
  raster: Schema.Literal("gpu"), encoder: Schema.Literal("vaapi-h264 qp 12"),
  profile: Schema.Struct({ surfaces: Schema.Struct({ outputs: Schema.Int, decoded: Schema.Int, alphaImports: Schema.Int }) }),
});
const collect = Effect.fn("certify.experimental")(function* (root: string, dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const { cases } = yield* readBundle(root, reference.digest);
  const results = yield* Effect.forEach(cases, Effect.fnUntraced(function* (c) {
    const prefix = join(dir, c.id);
    const trace = yield* fs.readFileString(prefix + ".trace");
    const log = yield* fs.readFileString(prefix + ".json");
    const { width, height, frames, seconds, encoder, profile } = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(job))(log);
    const counters = profile.surfaces;
    if (dependencies(trace).length || !/openat\(.*"\/dev\/dri\/renderD128".* = [0-9]+/.test(trace) ||
        counters.outputs !== c.frames || (c.features.includes("video") && counters.decoded < 1) ||
        (c.features.includes("opacity") && counters.alphaImports < 1))
      return yield* new SuiteError({ message: "Invalid AMD execution evidence " + c.id });
    return { id: c.id, width, height, frames, seconds, raster: "experiment", encoder, sha256: sha(yield* fs.readFile(prefix + ".mp4")) };
  }));
  const run: typeof Run.Type = { version: 1, build: "9abbc19-adapter", digest: reference.digest, bun: Bun.version,
    platform: [platform(), arch(), release(), cpus()[0]?.model, "radeonsi /dev/dri/renderD128"].join(" "), results };
  yield* fs.writeFileString(join(dir, "run.json"), JSON.stringify(run, null, 2));
});
const [root, dir] = process.argv.slice(2);
if (!root || !dir) throw new Error("Expected BUNDLE EXPERIMENT");
await Effect.runPromise(collect(root, dir).pipe(Effect.provide(TongueServices.layer)));
