// A full two-hour software time-lapse and a late trim from a two-hour GPU
// timeline. Run in separate sandboxes with no dependency on external media.
import { join, resolve } from "node:path";
import { Effect, FileSystem } from "effect";
import { openFilm, rendererLayer, renderVideo, TongueServices } from "@tongue-core/sdk";
import { makeMedia } from "../../packages/renderer/src/index.ts";
import { nativeRenderer } from "../../packages/renderer/src/native.ts";
import { SuiteError } from "./bundle.ts";

const run = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cpu = process.argv[2] === "cpu";
  const root = resolve(".bench/gpu");
  const provider = yield* nativeRenderer({ renderer: cpu ? "cpu" : "amd" });
  const media = yield* makeMedia({ cache: join(root, "cache") });
  const fps = cpu ? 1 : 30;
  const length = 7200 * fps;
  const from = cpu ? 0 : length - 181;
  const path = join(root, "film.tsx");
  yield* fs.writeFileString(join(root, "package.json"), JSON.stringify({ private: true, type: "module" }));
  yield* fs.writeFileString(path, `import { Clip, Film, now, scene, Stage, Track } from "@tongue-core/film";
const Clock = scene({ name: "clock", duration: ${length}, render: () =>
  <Stage><div style={{ position: "absolute", left: now().frame % 128, top: 12, width: 32, height: 120, background: "#ff5b24" }}/></Stage>
});
export default <Film width={160} height={144} fps={${fps}} background="#123450">
  <Track id="clock"><Clip scene={Clock} props={{}} id="counter" /></Track>
</Film>;`);
  const runFilm = Effect.gen(function* () {
    const film = yield* openFilm(path);
    const out = join(root, "long.mp4");
    const result = yield* renderVideo(film, { out, from, audioBitrate: "64k" });
    const [video, audio] = (yield* media.inspect(out)).streams;
    const duration = (length - from) * (48000 / fps);
    if (result.frames !== length - from || video?.duration_ts !== duration || audio?.duration_ts !== duration ||
        (yield* fs.readDirectory(root)).some(n => n.startsWith(".gpu-")))
      return yield* new SuiteError({ message: "Long timeline duration or cleanup failed" });
    console.log(provider.id, result.frames, "frames,", audio.duration_ts, "audio samples,", result.workers, "workers,", result.seconds, "seconds");
  });
  yield* runFilm.pipe(Effect.provide(rendererLayer({ provider, policy: { native: true, gpuVideo: !cpu } })));
});
await Effect.runPromise(run.pipe(Effect.provide(TongueServices.layer)));
