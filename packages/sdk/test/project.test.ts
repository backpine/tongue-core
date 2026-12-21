import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { demuxMp4, parseProxyInfo } from "@tongue-core/engine";
import { planFilm } from "@tongue-core/film";
import { compileProject, loadProject } from "@tongue-core/project";
import { Effect } from "effect";
import { fileModuleHost, readProjectFiles } from "../src/build/build.ts";
import { checkFilm } from "../src/check.ts";
import { sdkVersion } from "../src/version.ts";
import { initProject } from "../src/init.ts";
import { buildFilm, openFilm, openProject } from "../src/project.ts";
import { importFilm } from "../src/render/film-loader.ts";
import { renderStills } from "../src/render/stills.ts";

// Film projects end to end, on every built-in template: init, build, and the guarantee that
// matters most. Frames drawn from film.json and the scene bundles are byte-identical to frames
// drawn from the project's own film.tsx.

const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>) => Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));
const failure = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>) => Effect.runPromise(Effect.flip(effect).pipe(Effect.provide(BunServices.layer)));
const scratch = mkdtempSync(join(tmpdir(), "tongue-projects-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A fresh project from a template. */
const made = async (template: string): Promise<string> => {
  const dir = join(scratch, `${template}-${Math.random().toString(36).slice(2, 8)}`);
  await run(initProject(dir, { template }));
  return dir;
};

/** Frames a template's film is checked at: its clips' starts, middles and the transitions. */
const FRAMES: Readonly<Record<string, ReadonlyArray<number>>> = {
  blank: [0, 30, 80, 88, 120, 149],
  "social-post": [10, 40, 77, 82, 120, 190, 212, 260],
  promo: [20, 78, 84, 120, 160, 190, 200, 230, 280, 300, 370],
};

describe("init", () => {
  test("a project from a template: its files, tongue.json, and editor types that point at this @tongue-core/film", async () => {
    const dir = await made("social-post");
    expect(JSON.parse(readFileSync(join(dir, "tongue.json"), "utf8"))).toEqual({ name: basename(dir), tongue: await Effect.runPromise(sdkVersion), template: "social-post" });
    expect(resolve(readlinkSync(join(dir, ".tongue/types/film"))).replaceAll("\\", "/")).toEndWith("packages/film");
    expect((await run(openProject(dir))).kind).toBe("project");
  });

  test("never into a folder that has something in it", async () => {
    const dir = await made("blank");
    expect((await failure(initProject(dir))).message).toEndWith("isn't empty; tongue init makes a project in a new or empty folder.");
  });

  test("an unknown template names the ones there are", async () => {
    expect((await failure(initProject(join(scratch, "x"), { template: "nope" }))).message).toBe('There is no template "nope" (templates: blank, promo, social-post).');
  });
});

describe("build", () => {
  test("dist holds build.json, film.json and the scene bundles; building again gives the same bytes", async () => {
    const dir = await made("promo");
    const first = await run(buildFilm(dir));
    expect(first.dir).toBe(join(dir, "dist"));
    expect(first.build.files.map((f) => f.path).slice(0, 2)).toEqual(["build.json", "film.json"]);
    const texts = first.build.files.map((f) => readFileSync(join(dir, "dist", f.path), "utf8"));
    expect(texts).toEqual(first.build.files.map((f) => f.text));
    const second = await run(buildFilm(dir));
    expect(second.build.files).toEqual(first.build.files);
  });

  test("a build is everything a player needs: build.json lists the imported assets, and they are beside it", async () => {
    const dir = await made("promo");
    const built = await run(buildFilm(dir));
    const files = built.build.manifest.assets.files;
    expect(built.build.manifest.assets.dir).toBe("assets");
    const paths = files.map((f) => f.path);
    expect(paths.filter((p) => !p.includes("/proxy/"))).toEqual(["fonts/fraunces.ttf", "fonts/inter.ttf", "images/dusk.qoi", "video/aurora/info.json", "video/aurora/poster.qoi"]);
    // The video's proxy: four-second segments of H.264, each from a keyframe, as info.json says.
    const segments = paths.filter((p) => p.startsWith("video/aurora/proxy/"));
    const proxy = parseProxyInfo(readFileSync(join(dir, "dist/assets/video/aurora/info.json")));
    expect(proxy?.segments.length).toBe(segments.length);
    expect(segments.length).toBeGreaterThan(0);
    segments.forEach((path, k) => {
      const video = demuxMp4(new Uint8Array(readFileSync(join(dir, "dist/assets", path))));
      expect([video.codec.startsWith("avc1."), video.samples[0]?.key, video.samples.length]).toEqual([true, true, proxy?.segments[k]?.frames]);
      expect(video.samples.every((s) => s.cts === s.dts)).toBe(true); // no B-frames: decode order is display order
    });
    for (const file of files) {
      const bytes = readFileSync(join(dir, "dist/assets", file.path));
      expect(bytes.length).toBe(file.bytes);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(file.hash);
    }
    // A build for Tongue's own use links the project's imported assets instead of copying them.
    const work = await run(openFilm(dir));
    if (work.source.kind !== "build") throw new Error("a project renders from its build");
    expect(lstatSync(join(work.source.dir, "assets")).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(work.source.dir, "assets/fonts/inter.ttf")).length).toBe(files[1]?.bytes ?? -1);
  });

  test("the media's lengths come from importing it", async () => {
    const dir = await made("promo");
    writeFileSync(join(dir, "film.tsx"), readFileSync(join(dir, "film.tsx"), "utf8").replace("<Clip video={aurora} in={0} out={4} />", "<Clip video={aurora} />"));
    const built = await run(buildFilm(dir));
    const footage = built.build.doc.tracks[0]?.clips[1];
    expect(footage?.kind === "video" ? [footage.out, footage.duration] : null).toEqual([4, 120]);
  });

  test("a film module isn't a project", async () => {
    expect((await failure(buildFilm(join(import.meta.dir, "fixtures/tiny/film.tsx")))).message).toEndWith("is a film module; tongue build builds a film project (a folder with tongue.json).");
  });

  test("problems come back with their files", async () => {
    const dir = await made("blank");
    writeFileSync(join(dir, "scenes/outro.tsx"), readFileSync(join(dir, "scenes/outro.tsx"), "utf8").replace('name: "outro"', 'name: "end"'));
    const report = await run(checkFilm(dir));
    expect(report.ok).toBe(false);
    expect(report.problems).toEqual([{ kind: "load", file: "scenes/outro.tsx", message: 'scenes/outro.tsx exports scene "end"; a scene is named for its file, so name it "outro".' }]);
  });
});

describe("film.json draws the same frames as film.tsx", () => {
  for (const template of ["blank", "social-post", "promo"]) {
    test(template, async () => {
      const dir = await made(template);
      const fromDoc = await run(openFilm(dir));
      const media = { duration: (a: { readonly kind: string; readonly name: string }) => fromDoc.imported.durations.get(`${a.kind}:${a.name}`) ?? null };
      // The project's own timeline, through Tongue's compiler: film.tsx's bundle, planned directly.
      const project = await run(openProject(dir));
      const compiled = await run(compileProject(await run(readProjectFiles(dir))));
      const loaded = await run(loadProject(compiled, fileModuleHost(join(project.workDir, "modules"))));
      const bundled = planFilm(loaded.film, { stableIds: true, assets: loaded.declared, media });
      // And the way a film module loads: film.tsx bundled by Bun's own bundler against the SDK's
      // @tongue-core/film, with none of Tongue's compiler.
      const imported = await importFilm(project.film, project.workDir);
      const direct = planFilm(imported.value, { assets: imported.declared, media });

      const frames = FRAMES[template] ?? [];
      const draw = (plan: typeof bundled, name: string) => run(renderStills({ ...fromDoc, plan, assets: plan.assets }, { frames, scale: 0.25, outDir: join(dir, `out/${name}`) }));
      const fromJson = await draw(fromDoc.plan, "doc");
      for (const other of [await draw(bundled, "bundled"), await draw(direct, "direct")]) {
        expect(other.map((s) => s.frame)).toEqual(fromJson.map((s) => s.frame));
        fromJson.forEach((still, i) => expect(Buffer.compare(readFileSync(still.path), readFileSync(other[i]?.path ?? ""))).toBe(0));
      }
    }, 60_000);
  }
});

describe("one scene on its own", () => {
  test("plays from frame 0 for as long as the scene runs, with the props given", async () => {
    const dir = await made("social-post");
    const points = await run(openFilm(dir, { scene: { id: "points", props: { title: "Pack these", points: ["Water", "Snacks"] } } }));
    expect(points.plan.length).toBe(30 + 2 * 16 + 40);
    expect(points.plan.tracks.map((t) => t.clips.map((c) => c.id))).toEqual([["points"]]);
    if (points.source.kind !== "build") throw new Error("a project renders from its build");
    expect(points.source.dir).toStartWith(join(dir, ".tongue/builds/"));
    expect(points.source.manifest).toMatch(/^scene-points\.[0-9a-f]{12}\.build\.json$/);
    const manifest: unknown = JSON.parse(readFileSync(join(points.source.dir, points.source.manifest), "utf8"));
    const film = typeof manifest === "object" && manifest !== null && "film" in manifest && typeof manifest.film === "string" ? manifest.film : "";
    expect(readFileSync(join(points.source.dir, film), "utf8")).toContain('"title": "Pack these"');
  });

  test("builds for Tongue's own use are named by their content: the same project, the same folder", async () => {
    const dir = await made("blank");
    const [a, b] = [await run(openFilm(dir)), await run(openFilm(dir))];
    expect(a.source).toEqual(b.source);
    writeFileSync(join(dir, "film.tsx"), readFileSync(join(dir, "film.tsx"), "utf8").replace("Made with Tongue", "Made with care"));
    const c = await run(openFilm(dir));
    expect(c.source.kind === "build" && a.source.kind === "build" ? c.source.dir !== a.source.dir : false).toBe(true);
  });

  test("props the scene rejects are named", async () => {
    const dir = await made("social-post");
    expect((await failure(openFilm(dir, { scene: { id: "points", props: { title: 3 } } }))).message).toStartWith('Scene "points" doesn\'t take these props: ');
  });
});
