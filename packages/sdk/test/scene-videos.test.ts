import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { openFilm } from "../src/project.ts";
import { renderVideo } from "../src/render/pipeline.ts";
import { renderStills } from "../src/render/stills.ts";
import { runTool } from "../src/tools.ts";

// Scenes that show several frames of one video file at once, through <video>s found only while a
// frame is drawn: every frame they show has to stay decoded until that film frame is done, however
// many there are and however long one of them is held. pattern.mp4 is the tiny fixture's clip
// (320 × 180, 30 fps, 60 frames, a different picture every frame).

const fixture = join(import.meta.dir, "fixtures/scene-videos");
const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>) => Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));
const clean = () => {
  for (const sub of [".tongue", "out"]) rmSync(join(fixture, sub), { recursive: true, force: true });
};
beforeAll(clean);
afterAll(clean);

/** One MD5 per frame of a rendered video, of the part inside `crop` (ffmpeg's w:h:x:y). */
const cropHashes = async (file: string, crop: string) => {
  const { stdout } = await run(runTool("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v", "-vf", `crop=${crop}`, "-f", "framemd5", "-"]).pipe(Effect.scoped));
  return stdout.split(/\r?\n/).filter((l) => l !== "" && !l.startsWith("#")).map((l) => l.split(",").at(-1)?.trim() ?? "");
};

describe("a scene showing several frames of one video", () => {
  test("a frame one <video> holds stays decoded while another of the same file plays on", async () => {
    const film = await run(openFilm(join(fixture, "held.tsx")));
    // One worker, so one decoder cache sees every frame in order: the case that dropped frame 59.
    // Lossless, so each frame's pixels are exactly what was drawn.
    const result = await run(renderVideo(film, { out: join(fixture, "out/held.mp4"), raster: "wasm", encoder: "x264", settings: { preset: "ultrafast", crf: 0 }, workers: 1 }));
    expect(result.frames).toBe(30);
    // Inside the left <video>: frames 54 to 59, then 59 held to the end.
    const left = await cropHashes(result.out, "150:80:4:50");
    expect(left.length).toBe(30);
    expect(new Set(left.slice(0, 6)).size).toBe(6);
    expect(new Set(left.slice(5)).size).toBe(1);
    // Inside the right <video>: frames 0 to 29, each one different.
    const right = await cropHashes(result.out, "150:80:166:50");
    expect(new Set(right).size).toBe(30);
  }, 60_000);

  test("one film frame can show five frames of one video", async () => {
    const film = await run(openFilm(join(fixture, "five.tsx")));
    const stills = await run(renderStills(film, { frames: [0, 23, 29], scale: 1, outDir: join(fixture, "out/stills") }));
    expect(stills.map((s) => s.frame)).toEqual([0, 23, 29]);
    const result = await run(renderVideo(film, { out: join(fixture, "out/five.mp4"), raster: "wasm", encoder: "x264", workers: 1 }));
    expect(result.frames).toBe(30);
  }, 60_000);
});
