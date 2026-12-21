import { resolve } from "node:path";
import { Effect } from "effect";
import { rendererLayer, TongueServices } from "@tongue-core/sdk";
import { amdRenderer } from "../../packages/renderer/src/gpu/provider.ts";
import { backends } from "../../packages/renderer/src/backends/definitions.ts";
import { run, studioWorkers } from "./run.ts";

const main = Effect.gen(function* () {
  const [root, digest, build, only] = process.argv.slice(2);
  if (!root || !digest || !build) return yield* Effect.fail(new Error("Expected bundle digest build [studio]"));
  const device = process.env["AMD_RENDER_NODE"];
  const provider = yield* amdRenderer(device ? { device } : {});
  const { maxWorkers, encoders } = backends.amd;
  const report = yield* run(resolve(root), digest, resolve(".bench/gpu/movies"), build, "gpu", only, id => ({
    raster: "gpu", workers: studioWorkers(id, maxWorkers),
    encoder: ["fold", "lens", "hevc"].includes(id) ? encoders.hevc : encoders.h264,
  })).pipe(Effect.provide(rendererLayer({ provider, policy: { native: true, gpuVideo: true } })));
  console.log(provider.id, provider.device, report.results.length, "studios");
});
await Effect.runPromise(main.pipe(Effect.provide(TongueServices.layer)));
