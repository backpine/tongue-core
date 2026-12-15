import { resolve } from "node:path";
import { Effect } from "effect";
import { rendererLayer, TongueServices } from "@tongue-core/sdk";
import { cpuRenderer } from "../../packages/renderer/src/cpu/provider.ts";
import { run } from "./run.ts";

const main = Effect.gen(function* () {
  const [root, digest, build, only] = process.argv.slice(2);
  if (!root || !digest || !build) return yield* Effect.fail(new Error("Expected bundle digest build [studio]"));
  const provider = yield* cpuRenderer();
  const report = yield* run(resolve(root), digest, resolve(".bench/gpu/movies"), build, "native", only, id => ({
    workers: id === "parallel" ? 4 : id === "curtain" ? 2 : 1,
    encoder: ["fold", "lens", "hevc"].includes(id) ? "x265" : "x264",
    settings: { crf: 12 },
  }), 4).pipe(Effect.provide(rendererLayer({ provider, policy: { native: true } })));
  console.log(provider.id, report.results.length, "studios");
});
await Effect.runPromise(main.pipe(Effect.provide(TongueServices.layer)));
