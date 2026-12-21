import { resolve } from "node:path";
import { Effect } from "effect";
import { rendererLayer, TongueServices } from "@tongue-core/sdk";
import { cpuRenderer } from "../../packages/renderer/src/cpu/provider.ts";
import { backends } from "../../packages/renderer/src/backends/definitions.ts";
import { run, studioWorkers } from "./run.ts";

const main = Effect.gen(function* () {
  const [root, digest, build, only] = process.argv.slice(2);
  if (!root || !digest || !build) return yield* Effect.fail(new Error("Expected bundle digest build [studio]"));
  const provider = yield* cpuRenderer();
  const { maxWorkers, encoders } = backends.cpu;
  const report = yield* run(resolve(root), digest, resolve(".bench/gpu/movies"), build, "native", only, id => ({
    workers: studioWorkers(id, maxWorkers),
    encoder: ["fold", "lens", "hevc"].includes(id) ? encoders.hevc : encoders.h264,
    settings: { crf: 12 },
  }), 4).pipe(Effect.provide(rendererLayer({ provider, policy: { native: true } })));
  console.log(provider.id, report.results.length, "studios");
});
await Effect.runPromise(main.pipe(Effect.provide(TongueServices.layer)));
