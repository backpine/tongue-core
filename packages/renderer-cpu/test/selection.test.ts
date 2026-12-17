// Automatic selection falling back to software, and a pinned CPU export, end to end.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { openFilm, rendererLayer, renderVideo, TongueServices } from "@tongue-core/sdk";
import { nativeRenderer } from "../../renderer/src/native.ts";
import { makeMedia } from "../../renderer/src/index.ts";

function softwareTrim(renderer: "auto" | "cpu") {
  return Effect.runPromise(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ directory: join(import.meta.dir, ".."), prefix: ".selection-" });
    const path = join(dir, "film.tsx");
    yield* fs.writeFileString(path, 'import { Clip, Film, scene, Stage, Track } from "@tongue-core/film";\n' +
      'const s=scene({name:"one",duration:48,render:()=><Stage/>}); export default <Film width={320} height={180} fps={48}><Track id="v"><Clip id="a" scene={s} props={{}}/></Track></Film>');
    const provider = yield* nativeRenderer({ renderer, cache: dir });
    const result = yield* Effect.gen(function* () {
      const film = yield* openFilm(path);
      const encoder = renderer === "cpu" ? "x265" : "auto";
      return yield* renderVideo(film, { encoder, from: 3, to: 27, workers: 2, out: join(dir, "movie.mp4") });
    }).pipe(Effect.provide(rendererLayer({ provider, policy: { native: true } })));
    expect(result.profile.device?.provider).toBe("cpu-linux-sdr");
    if (renderer === "auto") expect(result.profile.device?.fallbackReason).toBeTruthy();
    else expect(result.profile.device?.fallbackReason).toBeUndefined();
    const media = yield* makeMedia({ cache: dir });
    const index = yield* media.inspect(result.out);
    const video = index.streams.find(s => s.codec_type === "video");
    expect(video?.codec_name).toBe(renderer === "cpu" ? "hevc" : "h264");
    expect(video?.nb_frames).toBe("24");
    expect(index.streams.find(s => s.codec_type === "audio")?.duration_ts).toBe(24000);
  }).pipe(Effect.scoped, Effect.provide(TongueServices.layer)));
}

test("automatic 48 fps trim uses software and preserves picture and audio duration", () => softwareTrim("auto"), 30000);
test("CPU x265 export accepts a different codec library from the AVC probe", () => softwareTrim("cpu"), 30000);
