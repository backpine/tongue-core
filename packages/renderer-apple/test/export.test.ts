// Run this against the real Apple device. No software fallback or mocked counters.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { openFilm, rendererLayer, renderVideo, TongueServices } from "@tongue-core/sdk";
import { nativeRenderer } from "../../renderer/src/native.ts";

test("pinned Metal export, overlay and native audio", () =>
  Effect.runPromise(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ directory: join(import.meta.dir, ".."), prefix: ".apple-" });
    yield* fs.writeFileString(join(dir, "package.json"), JSON.stringify({ private: true, type: "module" }));
    const file = join(dir, "film.tsx");
    yield* fs.copyFile(join(import.meta.dir, "../../../tools/certify/assets/pattern.mp4"), join(dir, "source.mp4"));
    yield* fs.writeFileString(file, `import { Clip, Film, video, scene, Stage, Track } from "@tongue-core/film";
      const v=video("source.mp4");
      const s=scene({ name:"mark", duration:30, render:()=> <Stage><div style={{width:40,height:40,background:"#ffffff"}}/></Stage> });
      export default <Film width={320} height={180} fps={30}><Track id="v"><Clip video={v} in={0} out={1}/></Track>
      <Track id="overlay"><Clip scene={s} props={{}}/></Track></Film>`);
    const provider = yield* nativeRenderer({ renderer: "apple", cache: dir, refresh: true });
    expect(provider.id).toBe("apple-macos-sdr");
    expect(provider.backendPackage?.name).toBe("@tongue-core/renderer-apple");
    const result = yield* Effect.gen(function* () {
      const film = yield* openFilm(file);
      return yield* renderVideo(film, { workers: 1, out: join(dir, "film.mp4") });
    }).pipe(Effect.provide(rendererLayer({ provider, policy: { native: true, gpuVideo: true } })));
    expect(result.profile.device?.node).toBe(provider.device);
    expect(result.profile.device?.workers[0]).toMatchObject({ encoded: 30, hostFrames: 0, retainedSurfaces: 0 });
    expect(result.profile.device?.workers[0]?.decoded).toBeGreaterThan(0);
    const frame = Bun.spawnSync(["ffmpeg", "-v", "error", "-xerror", "-i", result.out, "-an", "-vf", "crop=2:2:10:10", "-pix_fmt", "yuv420p", "-f", "rawvideo", "-"]);
    expect(frame.exitCode).toBe(0);
    expect(frame.stdout.length).toBe(180);
    for (let i = 0; i < 30; i++) expect(frame.stdout.readUInt8(i * 6)).toBeGreaterThan(225);
    const audio = Bun.spawnSync(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=duration_ts", "-of", "csv=p=0", result.out]);
    expect(audio.stdout.toString().trim()).toBe("48000");
  }).pipe(Effect.scoped, Effect.provide(TongueServices.layer))), 60000);

test("Standard reduces actual H.264 bytes with the same duration, audio and frame count", () =>
  Effect.runPromise(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ directory: join(import.meta.dir, ".."), prefix: ".apple-" });
    yield* fs.writeFileString(join(dir, "package.json"), JSON.stringify({ private: true, type: "module" }));
    const file = join(dir, "film.tsx");
    yield* fs.copyFile(join(import.meta.dir, "../../../apps/demo/assets/source/video/launch.mp4"), join(dir, "source.mp4"));
    yield* fs.writeFileString(file, `import { Clip, Film, video, Track } from "@tongue-core/film";
      const v=video("source.mp4");
      export default <Film width={1920} height={1080} fps={30}>
        <Track id="v"><Clip video={v} in={19} out={25}/></Track>
      </Film>`);
    const provider = yield* nativeRenderer({ renderer: "apple", cache: dir });
    yield* Effect.gen(function* () {
      const film = yield* openFilm(file);
      const encode = (appleH264Quality: "standard" | "maximum") => Effect.gen(function* () {
        const out = join(dir, appleH264Quality + ".mp4");
        const result = yield* renderVideo(film, { out, workers: 2, appleH264Quality });
        const device = result.profile.device;
        expect(device?.appleH264).toEqual(appleH264Quality === "standard"
          ? { quality: "standard", targetBps: 12_000_000 } : { quality: "maximum" });
        expect(device?.workers.map(w => w.encoded)).toEqual([90, 90]);
        const probe = Bun.spawnSync(["ffprobe", "-v", "error", "-show_entries",
          "stream=codec_name,nb_frames,duration", "-of", "csv=p=0", out]);
        expect(probe.exitCode).toBe(0);
        expect(probe.stdout.toString()).toContain("h264,6.000000,180");
        expect(probe.stdout.toString()).toContain("aac,6.000000,");
        const audio = Bun.spawnSync(["ffmpeg", "-v", "error", "-i", out, "-map", "0:a", "-c", "copy", "-f", "hash", "-"]);
        expect(audio.exitCode).toBe(0);
        return { bytes: Bun.file(out).size, audio: audio.stdout.toString() };
      });
      const standard = yield* encode("standard");
      const maximum = yield* encode("maximum");
      expect(standard.audio).toBe(maximum.audio);
      expect(standard.bytes).toBeLessThan(maximum.bytes);
      // Allow a short clip to overshoot the average video target, including AAC and MP4 overhead.
      expect(standard.bytes).toBeLessThan(18_000_000);
    }).pipe(Effect.provide(rendererLayer({ provider, policy: { native: true, gpuVideo: true } })));
  }).pipe(Effect.scoped, Effect.provide(TongueServices.layer))), 60000);
