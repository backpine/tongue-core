// Run this against the real Apple device. No software fallback or mocked counters.
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { openFilm, rendererLayer, renderVideo, TongueServices } from "@tongue-core/sdk";
import { nativeRenderer, requiredBackend } from "../src/native.ts";
import { planExport } from "../src/video/profile.ts";

test("Apple selection separates generic GPU requests from vendor pins", () => {
  expect(requiredBackend({ raster: "gpu" })).toBe("gpu");
  expect(requiredBackend({ encoder: "videotoolbox-hevc" })).toBe("apple");
  expect(requiredBackend({ encoder: "videotoolbox-h264", settings: { qp: 14 } })).toBe("conflict");
  expect(requiredBackend({ raster: "gpu", encoder: "x264" })).toBe("conflict");
  const timeline = { width: 1080, height: 1920, fps: 30, length: 120 };
  const run = (workers: number, available = 8192) => Effect.runSync(Effect.result(planExport(timeline,
    { workers, encoder: "videotoolbox-hevc" }, available, "apple")));
  expect(run(2)._tag).toBe("Success");
  expect(run(3)._tag).toBe("Failure");
  expect(run(2, 512)._tag).toBe("Failure");
});

const built = process.platform === "darwin" && process.arch === "arm64" && existsSync(join(import.meta.dir, "../../renderer-apple/target/bin/apple.sha256"));
test.skipIf(!built && !process.env["TONGUE_TEST_APPLE"])("pinned Metal export, overlay and native audio", () =>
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
