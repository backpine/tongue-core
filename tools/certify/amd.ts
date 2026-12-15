import { resolve } from "node:path";
import { Effect } from "effect";
import { rendererLayer, TongueServices } from "@tongue-core/sdk";
import { amdRenderer } from "../../packages/renderer/src/gpu/provider.ts";
import { run } from "./run.ts";

const main = Effect.gen(function* () {
  const [root, digest, build, only] = process.argv.slice(2);
  if (!root || !digest || !build) return yield* Effect.fail(new Error("Expected bundle digest build [studio]"));
  const device = process.env["AMD_RENDER_NODE"];
  const provider = yield* amdRenderer(device ? { device } : {});
  const report = yield* run(resolve(root), digest, resolve(".bench/gpu/movies"), build, "gpu", only, id => ({
    raster: "gpu", workers: id === "parallel" ? 4 : id === "curtain" ? 2 : 1,
    encoder: ["fold", "lens", "hevc"].includes(id) ? "vaapi-hevc" : "vaapi-h264",
  })).pipe(Effect.provide(rendererLayer({ provider, policy: { native: true, gpuVideo: true } })));
  console.log(provider.id, provider.device, report.results.length, "studios");
});
await Effect.runPromise(main.pipe(Effect.provide(TongueServices.layer)));
