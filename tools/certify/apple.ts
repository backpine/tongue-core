// Exercise a real Metal provider, with FFmpeg unavailable to candidate workers.
import { resolve } from "node:path";
import { Effect } from "effect";
import { rendererLayer, TongueServices } from "@tongue-core/sdk";
import { appleRenderer } from "../../packages/renderer/src/apple/provider.ts";
import { run } from "./run.ts";
import reference from "./reference.json";

const main = Effect.gen(function* () {
  const [root, out, build, only] = process.argv.slice(2);
  if (!root || !out || !build) return yield* Effect.fail(new Error("Expected bundle output build [studio]"));
  const provider = yield* appleRenderer({ refresh: true });
  const report = yield* run(resolve(root), reference.digest, resolve(out), build, "gpu", only, id => ({
    raster: "gpu", workers: ["parallel", "curtain"].includes(id) ? 2 : 1,
    encoder: "videotoolbox-h264",
  })).pipe(Effect.provide(rendererLayer({ provider, policy: { native: true, gpuVideo: true } })));
  console.log(provider.id, provider.device, report.results.length, "studios");
});
await Effect.runPromise(main.pipe(Effect.provide(TongueServices.layer)));
