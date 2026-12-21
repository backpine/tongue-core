import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VideoAsset } from "@tongue-core/film";
import { Effect } from "effect";
import { initProject } from "../src/init.ts";
import { buildFilm, openFilm, videoInputs, type OpenFilm } from "../src/project.ts";
import { renderVideo, type VideoOptions } from "../src/render/pipeline.ts";
import { renderStills } from "../src/render/stills.ts";
import * as TongueServices from "../src/TongueServices.ts";

// Video frames in renders: footage is decoded from each video's original file, and a frame that
// can't be (the file isn't there, ffmpeg can't read it, it's shorter than its import said) fails
// the render with what went wrong, never a poster frozen in its place. Builds render too, with
// `sources` saying where their footage is.

const run = <A, E>(effect: Effect.Effect<A, E, TongueServices.TongueServices>) => Effect.runPromise(effect.pipe(Effect.provide(TongueServices.layer)));
const failure = <A, E>(effect: Effect.Effect<A, E, TongueServices.TongueServices>) => Effect.runPromise(Effect.flip(effect).pipe(Effect.provide(TongueServices.layer)));
const scratch = mkdtempSync(join(tmpdir(), "tongue-video-inputs-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const fast = { raster: "wasm", encoder: "x264", workers: 1 } satisfies VideoOptions;
const ffmpeg = (...args: ReadonlyArray<string>) => {
  const r = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", ...args]);
  if (r.exitCode !== 0) throw new Error(new TextDecoder().decode(r.stderr));
  return new Uint8Array(r.stdout);
};
/** The MD5 of each video frame of an MP4, in order. */
const frameHashes = (file: string): ReadonlyArray<string> =>
  new TextDecoder().decode(ffmpeg("-i", file, "-map", "0:v", "-f", "framemd5", "-")).split(/\r?\n/).filter((l) => l && !l.startsWith("#")).map((l) => l.split(",").at(-1)?.trim() ?? "");

/** The tiny fixture (a 50-frame film: a title, then the "tiny-pattern" clip from frame 20, which
 *  changes every frame), copied and opened, so a test can do what it likes to its media. */
const tiny = async (): Promise<{ readonly film: OpenFilm; readonly video: string }> => {
  const dir = mkdtempSync(join(scratch, "tiny-"));
  cpSync(join(import.meta.dir, "fixtures/tiny"), dir, { recursive: true, filter: (src) => !/[/\\](\.tongue|out)$/.test(src) });
  return { film: await run(openFilm(join(dir, "film.tsx"))), video: join(dir, "media/pattern.mp4") };
};

describe("footage in a render", () => {
  test("moves: every frame of the clip is a different picture", async () => {
    const { film } = await tiny();
    const result = await run(renderVideo(film, { ...fast, out: join(film.project.root, "out/moving.mp4") }));
    const clip = frameHashes(result.out).slice(20, 50);
    expect(clip.length).toBe(30);
    expect(new Set(clip).size).toBe(30);
  }, 60_000);

  test("whose file is gone fails before a frame is drawn, naming the video and where it was looked for", async () => {
    const { film, video } = await tiny();
    rmSync(video);
    const out = join(film.project.root, "out/missing.mp4");
    const error = await failure(renderVideo(film, { ...fast, out }));
    expect(error).toMatchObject({ _tag: "AssetFailure", asset: "video:tiny-pattern" });
    expect(error.message).toBe(`A render decodes each video from its original file, and video "tiny-pattern" at ${video} isn't there. Put it there, or say where it is: openFilm's sources option ({ "tiny-pattern": "/path/to/tiny-pattern.mp4" }), or --source tiny-pattern=/path/to/tiny-pattern.mp4 with the tongue command.`);
    expect(await failure(renderStills(film, { frames: [5], outDir: join(film.project.root, "out/stills") }))).toMatchObject({ _tag: "AssetFailure" });
  }, 60_000);

  test("that ffmpeg can't decode fails at the first frame that shows it, with ffmpeg's reason", async () => {
    const { film, video } = await tiny();
    writeFileSync(video, new Uint8Array(4096).fill(7));
    const error = await failure(renderVideo(film, { ...fast, out: join(film.project.root, "out/garbage.mp4"), segment: { min: 50, max: 50 } }));
    expect(error._tag).toBe("RenderFailure");
    // The clip starts at frame 20, fading in from nothing: frame 21 is the first that shows it.
    expect(error.message).toStartWith(`Frame 21: Video "tiny-pattern": ffmpeg couldn't decode ${video} (exit `);
    expect(error.message).toContain("Invalid data found when processing input");
    const still = await failure(renderStills(film, { frames: [30], outDir: join(film.project.root, "out/stills") }));
    expect(still.message).toStartWith(`Frame 30: Video "tiny-pattern": ffmpeg couldn't decode ${video}`);
  }, 60_000);

  test("shorter than its import said fails where the file runs out; a frame or two short holds its last frame", async () => {
    const { film, video } = await tiny();
    const original = readFileSync(video);
    const cut = (frames: number) => {
      const temp = join(film.project.root, "cut.mp4");
      writeFileSync(temp, original);
      ffmpeg("-i", temp, "-frames:v", String(frames), "-c:v", "libx264", "-pix_fmt", "yuv420p", video);
    };
    // The clip shows frames 0–29 of the file (its first second), at film frames 20–49.
    cut(10);
    const short = await failure(renderStills(film, { frames: [45], outDir: join(film.project.root, "out/short") }));
    expect(short.message).toBe(`Frame 45: Video "tiny-pattern": ${video} has no frame 25: it ends before frame 25, though its import counted 60 frames at 30 fps. Was the file replaced or cut short since it was imported?`);
    const rendered = await failure(renderVideo(film, { ...fast, out: join(film.project.root, "out/short.mp4"), segment: { min: 50, max: 50 } }));
    // Frames 10 and 11 hold frame 9 (two frames short is within what probing can be off by); 12 can't.
    expect(rendered.message).toBe(`Frame 32: Video "tiny-pattern": ${video} has no frame 12: it ends after frame 9, though its import counted 60 frames at 30 fps. Was the file replaced or cut short since it was imported?`);
    cut(29);
    const held = await run(renderStills(film, { frames: [48, 49], outDir: join(film.project.root, "out/held") }));
    const [a, b] = held.map((s) => Bun.hash(readFileSync(s.path)));
    expect(a).toBe(b);
  }, 60_000);
});

describe("builds", () => {
  let project = "";
  let copy = "";
  let aurora = "";
  beforeAll(async () => {
    project = join(scratch, "promo");
    await run(initProject(project, { template: "promo" }));
    await run(buildFilm(project));
    aurora = join(project, "assets/video/aurora.mp4");
    // A build on its own, without the project's media: what a render service is given.
    copy = mkdtempSync(join(scratch, "build-"));
    cpSync(join(project, "dist"), copy, { recursive: true });
  }, 120_000);

  test("a build folder opens as a film, and the imported facts don't name the machine that built it", async () => {
    const film = await run(openFilm(copy));
    expect(film.project).toMatchObject({ kind: "build", root: copy, assetsDir: join(copy, "assets") });
    expect(film.plan.length).toBe(375);
    expect(Object.keys(JSON.parse(readFileSync(join(copy, "assets/video/aurora/info.json"), "utf8")))).not.toContain("source");
    expect(JSON.stringify(readFileSync(join(copy, "assets/video/aurora/info.json"), "utf8"))).not.toContain(project);
  }, 60_000);

  test("without its footage, a build's render fails before drawing, naming what's missing", async () => {
    const film = await run(openFilm(copy));
    const error = await failure(renderVideo(film, { ...fast, scale: 0.1, from: 100, to: 104, out: join(copy, "out/x.mp4") }));
    expect(error).toMatchObject({ _tag: "AssetFailure", asset: "video:aurora" });
    expect(error.message).toContain(`video "aurora" at ${join(copy, "assets/video/aurora.mp4")} isn't there`);
  }, 60_000);

  test("with `sources`, a build renders its footage from where it is", async () => {
    const film = await run(openFilm(copy, { sources: { aurora } }));
    expect(videoInputs(film)).toEqual({ aurora });
    const result = await run(renderVideo(film, { ...fast, scale: 0.1, from: 100, to: 110, out: join(copy, "out/aurora.mp4") }));
    expect(new Set(frameHashes(result.out)).size).toBe(10);
  }, 60_000);

  test("a project's own dist finds the footage in the project", async () => {
    const film = await run(openFilm(join(project, "dist")));
    expect(film.project).toMatchObject({ kind: "build", root: project, workDir: join(project, ".tongue") });
    expect(videoInputs(film)).toEqual({ aurora });
    const stills = await run(renderStills(film, { frames: [100, 101], scale: 0.1 }));
    expect(stills.map((s) => s.path)).toEqual([join(project, "out/stills/f00100.png"), join(project, "out/stills/f00101.png")]);
  }, 60_000);

  test("a video's input is its own: names that objects already have (constructor) are just names", async () => {
    const film = await run(openFilm(copy, { sources: { aurora } }));
    const constructor: VideoAsset = { kind: "video", name: "constructor", source: "media/constructor.mp4", maxSize: 1920 };
    const named = { ...film, assets: [...film.assets, constructor] };
    expect(videoInputs(named)).toEqual({ aurora, constructor: join(copy, "media/constructor.mp4") });
  }, 60_000);

  test("sources must name the film's videos, and a build has no scenes to open alone", async () => {
    expect((await failure(openFilm(copy, { sources: { screen: "/x/screen.mp4" } }))).message).toBe('sources names "screen", which isn\'t a video of this film (its videos: aurora).');
    expect((await failure(openFilm(copy, { scene: { id: "intro" } }))).message).toBe("One scene on its own needs a film project (a folder with tongue.json); this is a build.");
  }, 60_000);
});

describe("default outputs", () => {
  test("a render without `out` goes to out/<name>.mp4, stills to out/stills", async () => {
    const { film } = await tiny();
    const result = await run(renderVideo(film, { ...fast, scale: 0.25, from: 0, to: 4 }));
    expect(result.out).toBe(join(film.project.root, "out/film.mp4"));
  }, 60_000);
});
