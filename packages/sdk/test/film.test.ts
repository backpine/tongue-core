import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Exit } from "effect";
import { checkFilm } from "../src/check.ts";
import { describeFilm, openFilm } from "../src/project.ts";
import { renderVideo, type RenderStart } from "../src/render/pipeline.ts";
import { renderStills } from "../src/render/stills.ts";
import { runTool } from "../src/tools.ts";

// The SDK end to end on the tiny fixture film: import, plan, check, stills and a video render.

const tiny = join(import.meta.dir, "fixtures/tiny");
const broken = join(import.meta.dir, "fixtures/broken");
const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>) => Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));
const clean = () => {
  for (const dir of [tiny, broken]) for (const sub of [".tongue", "out"]) rmSync(join(dir, sub), { recursive: true, force: true });
};
beforeAll(clean);
afterAll(clean);

describe("openFilm", () => {
  test("imports the film's assets, then skips them while unchanged", async () => {
    const first = await run(openFilm(join(tiny, "film.tsx")));
    expect([...first.imported.imported].sort()).toEqual(["audio:tiny-tone", "font:tiny-figtree", "video:tiny-pattern"]);
    expect(first.imported.durations.get("video:tiny-pattern")).toBeCloseTo(2, 1);
    const again = await run(openFilm(join(tiny, "film.tsx")));
    expect(again.imported.imported).toEqual([]);
    expect(again.imported.skipped.length).toBe(3);
  });

  test("plans the timeline: title, a fade, one second of video", async () => {
    const film = await run(openFilm(join(tiny, "film.tsx")));
    expect(film.project.root).toBe(tiny);
    // 20 frames of title, then the 30 frames of video; the fade extends the title under the video.
    expect(film.plan.length).toBe(50);
    const { text, summary } = describeFilm(film);
    expect(summary.tracks.map((t) => t.id)).toEqual(["main", "sound"]);
    expect(text).toContain("tiny-pattern");
  });

  test("a missing film fails with what to fix", async () => {
    const exit = await Effect.runPromiseExit(openFilm(join(tiny, "nope.tsx")).pipe(Effect.provide(BunServices.layer)));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("There is no film at");
  });
});

describe("checkFilm", () => {
  test("a good film is ok, with its timeline", async () => {
    const report = await run(checkFilm(join(tiny, "film.tsx")));
    expect(report.ok).toBe(true);
    expect(report.summary?.length).toBe(50);
  });

  test("a broken film comes back as problems, not a failure", async () => {
    const report = await run(checkFilm(join(broken, "film.tsx")));
    expect(report.ok).toBe(false);
    expect(report.problems[0]?.kind).toBe("timeline");
    expect(report.problems[0]?.message).toContain("ends with a transition");
  });
});

describe("rendering", () => {
  test("stills are PNGs at the asked scale, and the video clip shows decoded frames", async () => {
    const film = await run(openFilm(join(tiny, "film.tsx")));
    const outDir = join(tiny, "out/stills");
    const stills = await run(renderStills(film, { frames: [5, 30, 40], scale: 1, outDir }));
    expect(stills.map((s) => s.frame)).toEqual([5, 30, 40]);
    const png = await Bun.file(stills[0]?.path ?? "").bytes();
    expect([...png.subarray(1, 4)].map((c) => String.fromCharCode(c)).join("")).toBe("PNG");
    expect(new DataView(png.buffer, png.byteOffset).getUint32(16)).toBe(320);
    // The pattern moves every frame: two frames of the clip differ (a poster would not).
    const [a, b] = await Promise.all([Bun.file(stills[1]?.path ?? "").bytes(), Bun.file(stills[2]?.path ?? "").bytes()]);
    expect(Bun.hash(a)).not.toBe(Bun.hash(b));
  });

  test("frames outside the film are refused", async () => {
    const film = await run(openFilm(join(tiny, "film.tsx")));
    const exit = await Effect.runPromiseExit(renderStills(film, { frames: [50], outDir: join(tiny, "out/x") }).pipe(Effect.provide(BunServices.layer)));
    expect(JSON.stringify(exit)).toContain("outside the film");
  });

  test("renders a video with sound, from several workers' segments", async () => {
    const film = await run(openFilm(join(tiny, "film.tsx")));
    const out = join(tiny, "out/tiny.mp4");
    const starts: Array<RenderStart> = [];
    const result = await run(renderVideo(film, { out, raster: "wasm", encoder: "x264", workers: 2, segment: { min: 8, max: 12 }, onStart: (start) => starts.push(start) }));
    expect(result).toMatchObject({ frames: 50, width: 320, height: 180, raster: "wasm", workers: 2 });
    // Workers asked for are used; the memory budget is still worked out, from the video's size.
    expect(starts[0]?.budget.limit).toBe("requested");
    expect(starts[0]?.budget.perWorker).toBeGreaterThan(500);
    // Where the time went: every stage measured, the clip's video decoded from at least one start,
    // and the render's own phases adding up to no more than it took.
    const { stages, decoders, wall } = result.profile;
    expect(stages.raster).toBeGreaterThan(0);
    expect(stages.compose).toBeGreaterThan(0);
    expect(stages.decode).toBeGreaterThan(0);
    expect(decoders.starts).toBeGreaterThanOrEqual(1);
    expect(wall.setup + wall.drawing + wall.soundtrack + wall.join).toBeLessThanOrEqual(result.seconds + 0.01);
    const { stdout } = await run(runTool("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", out]).pipe(Effect.scoped));
    expect(stdout.trim().split(/\r?\n/).sort()).toEqual(["audio", "video"]);
  }, 60_000);

  test("the frames don't depend on how many workers drew them, or in what pieces", async () => {
    const film = await run(openFilm(join(tiny, "film.tsx")));
    // Lossless, so the decoded frames are exactly what was drawn.
    const options = { raster: "wasm", encoder: "x264", settings: { preset: "ultrafast", crf: 0 }, segment: { min: 3, max: 5 } } satisfies Partial<Parameters<typeof renderVideo>[1]>;
    const frames = async (out: string) => (await run(runTool("ffmpeg", ["-v", "error", "-i", out, "-map", "0:v", "-f", "framemd5", "-"]).pipe(Effect.scoped))).stdout.split(/\r?\n/).filter((l) => l !== "" && !l.startsWith("#"));
    const one = await run(renderVideo(film, { ...options, out: join(tiny, "out/one.mp4"), workers: 1 }));
    const three = await run(renderVideo(film, { ...options, out: join(tiny, "out/three.mp4"), workers: 3 }));
    expect(one.profile.pieces).toBe(1);
    expect(three.profile.pieces).toBeGreaterThanOrEqual(3);
    const [a, b] = [await frames(one.out), await frames(three.out)];
    expect(a.length).toBe(50);
    expect(b).toEqual(a);
  }, 60_000);

  test("renders running side by side don't share their work, and clean up after themselves", async () => {
    const film = await run(openFilm(join(tiny, "film.tsx")));
    const options = { raster: "wasm", encoder: "x264", workers: 2, segment: { min: 6, max: 8 } } satisfies Partial<Parameters<typeof renderVideo>[1]>;
    const [a, b] = await run(Effect.all([
      renderVideo(film, { ...options, out: join(tiny, "out/side-a.mp4"), from: 0, to: 20, scale: 0.5 }),
      renderVideo(film, { ...options, out: join(tiny, "out/side-b.mp4"), from: 20, to: 50, scale: 0.25 }),
    ], { concurrency: "unbounded" }));
    expect(a).toMatchObject({ frames: 20, width: 160 });
    expect(b).toMatchObject({ frames: 30, width: 80 });
    expect(readdirSync(join(tiny, ".tongue/render"))).toEqual([]);
  }, 60_000);

  test("renders part of the film at half size", async () => {
    const film = await run(openFilm(join(tiny, "film.tsx")));
    const result = await run(renderVideo(film, { out: join(tiny, "out/part.mp4"), from: 10, to: 30, scale: 0.5, raster: "wasm", encoder: "x264", workers: 1 }));
    expect(result).toMatchObject({ frames: 20, width: 160, height: 90 });
    expect(result.duration).toBeCloseTo(20 / 30);
  }, 60_000);
});
