import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { RenderFailure } from "@tongue-core/sdk";
import { MEDIA_PROTOCOL } from "../index.ts";
import type { Media } from "./prepare.ts";
import type { Backend, Codec } from "./protocol.ts";
import { budgetMiB } from "./profile.ts";
import { runWorker } from "./run.ts";

const probe = Effect.fn("NativeVideo.probe")(function* (media: Media, backend: Backend, device: string, codec: Codec) {
  const fs = yield* FileSystem.FileSystem;
  const out = yield* fs.makeTempDirectoryScoped();
  const width = backend === "amd" && codec === "hevc" ? 1920 : 320;
  const height = backend === "amd" && codec === "hevc" ? 1080 : 180;
  const { metrics } = yield* runWorker({ backend, protocol: MEDIA_PROTOCOL, device, codec, budgetMiB, kind: "probe", width, height,
    file: join(import.meta.dir, "../../fixtures/probe.mp4"), out, alpha: false, frame: 0, segment: 120 });
  const path = join(out, "probe.mp4");
  yield* media.packageMovie({ video: [join(out, "00000.bin")], audio: null, fps: 30, frames: 1, codec, width, height }, path);
  const stream = (yield* media.inspect(path)).streams[0];
  if (stream?.codec_name !== codec || stream.nb_frames !== "1" || stream.width !== width || stream.height !== height)
    return yield* new RenderFailure({ message: "Invalid device probe output" });
  return metrics.driver;
}, Effect.scoped);

// The codec probes have disjoint worker processes, device contexts and scratch
// directories. Qualify both before import without adding their startup times.
export const qualify = Effect.fn("NativeVideo.qualify")(function* (media: Media, backend: Backend, device: string) {
  const [avc, hevc] = yield* Effect.all([
    probe(media, backend, device, "h264"), probe(media, backend, device, "hevc"),
  ], { concurrency: 2 });
  if (backend === "amd" && avc !== hevc)
    return yield* new RenderFailure({ message: "GPU driver changed during qualification" });
  return avc;
});
