import { describe, expect, test } from "bun:test";
import { buildProject, compileProject, extractFilm, formatFilmDoc, loadProject } from "@tongue-core/project";
import { edited, failure, fileHost, fixture, readProject, run } from "./support.ts";

// Building a project: its shape, its bundles, and film.json.

const basic = readProject(fixture("basic"));
const ASSETS = [{ path: "fonts/inter.ttf", bytes: 3, hash: "a".repeat(64) }, { path: "images/hero.qoi", bytes: 5, hash: "b".repeat(64) }];
const build = () => run(buildProject(basic, fileHost(), { tongue: "0.1.0", assets: ASSETS }));

describe("compileProject", () => {
  test("a bundle per scene, named after its content, importing nothing", async () => {
    const compiled = await run(compileProject(basic));
    expect([...compiled.scenes.keys()]).toEqual(["card", "hook", "unused"]);
    const hook = compiled.scenes.get("hook");
    expect(hook?.path).toMatch(/^scenes\/hook\.[0-9a-f]{12}\.js$/);
    expect(hook?.path).toContain(hook?.hash.slice(0, 12) ?? "?");
    expect(hook?.modules).toEqual(["assets.ts", "kit/brand.ts", "kit/headline.tsx", "scenes/hook.tsx"]);
    for (const bundle of [...compiled.scenes.values(), compiled.film]) expect(bundle.code).not.toMatch(/^\s*import\s/m);
    expect(compiled.film.modules).toEqual(["assets.ts", "film.tsx", "kit/brand.ts", "lib/copy.json"]);
    expect(compiled.film.code).toContain('"./scenes/hook.tsx":"scene:hook"');
  });

  test("the same files give the same bytes", async () => {
    const [a, b] = await Promise.all([run(compileProject(basic)), run(compileProject(new Map([...basic].reverse())))]);
    expect([...a.scenes.values()].map((s) => s.code)).toEqual([...b.scenes.values()].map((s) => s.code));
    expect(a.film.code).toBe(b.film.code);
    expect(a.source).toBe(b.source);
  });

  test("every problem with the project's shape, at once, with its file", async () => {
    const broken = edited(basic, {
      "tongue.json": null,
      "scenes/Bad Name.tsx": "export default 1;",
      "helpers.ts": "export const x = 1;",
      "src/thing.ts": "export const y = 1;",
      "assets/code.ts": "export const z = 1;",
    });
    const e = await failure(compileProject(broken));
    expect(e._tag).toBe("LayoutError");
    expect(e._tag === "LayoutError" ? e.problems.map((p) => p.file ?? "").sort() : []).toEqual(["assets/code.ts", "helpers.ts", "scenes/Bad Name.tsx", "src/thing.ts", "tongue.json"]);
  });

  test("what tools keep is no part of the film: hidden files and folders, tsconfig.json, dist/", async () => {
    const compiled = await run(compileProject(edited(basic, { ".vscode/settings.json": "{}", ".eslintrc.json": "{}", "tsconfig.json": "{}", "dist/film.json": "{}", "notes.md": "x" })));
    expect([...compiled.modules.keys()]).toEqual([...(await run(compileProject(basic))).modules.keys()]);
  });

  test("imports: only @tongue-core/film and the project's own files; only film.tsx imports scenes", async () => {
    const e = await failure(compileProject(edited(basic, {
      "kit/brand.ts": `import { t } from "@tongue-core/film";\nimport z from "zod";\nimport hook from "../scenes/hook.tsx";\nimport film from "../film.tsx";\nimport gone from "./gone.ts";\nexport const brand = t.kit({});\nexport const used = [z, hook, film, gone];\n`,
    })));
    const messages = e._tag === "LayoutError" ? e.problems.map((p) => p.message) : [];
    expect(messages).toEqual([
      'A film project imports only "@tongue-core/film" and its own files, not "zod".',
      "Only film.tsx imports scenes (kit/brand.ts imports scenes/hook.tsx); share code between scenes through kit/ or lib/.",
      "Nothing imports film.tsx (kit/brand.ts does): it is the timeline, the top of the project.",
      'Cannot find "./gone.ts" (imported by kit/brand.ts).',
    ]);
  });

  test("a syntax error names the file and line", async () => {
    const e = await failure(compileProject(edited(basic, { "scenes/unused.tsx": "import { scene } from \"@tongue-core/film\";\n\nexport default scene({ name: \"unused\", duration: 10, render: () => <div> });\n" })));
    expect(e._tag).toBe("CompileError");
    expect(e._tag === "CompileError" ? [e.file, e.line] : []).toEqual(["scenes/unused.tsx", 3]);
  });
});

describe("loading", () => {
  test("a scene's default export is the scene its file is named for", async () => {
    const compiled = await run(compileProject(edited(basic, { "scenes/unused.tsx": "import { scene } from \"@tongue-core/film\";\nexport default scene({ name: \"other\", duration: 10, render: () => null });\n" })));
    const e = await failure(loadProject(compiled, fileHost()));
    expect(e.message).toBe('scenes/unused.tsx exports scene "other"; a scene is named for its file, so name it "unused".');
  });

  test("a module that throws while loading is named", async () => {
    const compiled = await run(compileProject(edited(basic, { "lib/copy.json": null, "film.tsx": basic.get("film.tsx")?.replace('import copy from "./lib/copy.json";', 'const copy = { headline: "x" };\nthrow new Error("boom");') ?? "" })));
    const e = await failure(loadProject(compiled, fileHost()));
    expect(e.message).toBe("film.tsx threw while it loaded: boom");
  });
});

describe("film.json", () => {
  test("the timeline as data: ids, times, props by their schemas, assets by name, where each clip was written", async () => {
    const { doc } = await build();
    expect(doc.film).toEqual({ width: 640, height: 360, fps: 30, background: "#0e1116", tail: 6, length: 159 });
    expect(doc.kit).toEqual({ colors: { ink: "#f6efe3", accent: "#ff6b3d" }, fonts: { display: "inter" } });
    const [main, broll, sound] = doc.tracks;
    expect(main?.clips.map((c) => [c.id, c.kind, c.start, c.duration, c.end])).toEqual([
      ["hook", "scene", 0, 60, 60], ["card-one", "scene", 60, 31, 91], ["card-two", "scene", 91, 32, 123], ["hero", "image", 123, 30, 153],
    ]);
    expect(main?.clips[0]).toMatchObject({ kind: "scene", scene: "hook", props: { headline: "Fixed fast.", photo: "hero" }, origin: { file: "film.tsx", line: 11 } });
    expect(main?.clips[2]).toMatchObject({ props: { line: "bb", count: 2 }, origin: { file: "film.tsx", line: 15 } });
    expect(main?.transitions).toEqual([
      { style: "morph", from: "hook", to: "card-one", frames: 12, ease: "glide", start: 60, end: 72, origin: { file: "film.tsx", line: 12 }, others: { enter: "rise", exit: "fade", stagger: 2 }, sharedKeys: ["headline"] },
      { style: "fade", from: "card-one", to: "card-two", frames: 8, ease: "swift", start: 91, end: 99, origin: { file: "film.tsx", line: 14 } },
      { style: "push", from: "card-two", to: "hero", frames: 10, ease: "glide", start: 123, end: 133, origin: { file: "film.tsx", line: 16 }, direction: "up" },
    ]);
    expect(broll?.clips[0]).toEqual({ kind: "video", id: "kitchen", start: 10, duration: 60, end: 70, origin: { file: "film.tsx", line: 20 }, asset: "kitchen", in: 1, out: 3, speed: 1, reverse: false, freeze: false, fit: "cover", opacity: 0.5 });
    expect(sound).toMatchObject({ kind: "audio", clips: [{ kind: "audio", id: "tone", gain: -6, fadeIn: 0, fadeOut: 10, in: 0, out: 2 }] });
  });

  test("every scene is listed with its bundle, its props as JSON Schema, and its assets", async () => {
    const { doc } = await build();
    expect(doc.scenes.map((s) => [s.id, s.file, s.kit, s.keys])).toEqual([["card", "scenes/card.tsx", true, ["headline"]], ["hook", "scenes/hook.tsx", true, ["headline"]], ["unused", "scenes/unused.tsx", false, []]]);
    const card = doc.scenes[0];
    expect(card?.props).toEqual({ type: "object", properties: { line: { type: "string", maxLength: 40 }, count: { type: "integer", minimum: 1 } }, required: ["line"], additionalProperties: false });
    expect(doc.scenes[1]?.assets).toEqual([{ kind: "font", name: "inter" }, { kind: "image", name: "hero" }, { kind: "video", name: "kitchen" }, { kind: "audio", name: "tone" }]);
    expect(doc.assets.map((a) => `${a.kind}:${a.name}`)).toEqual(["font:inter", "image:hero", "video:kitchen", "audio:tone"]);
  });

  test("a build is build.json, film.json and the scene bundles, the same bytes every time", async () => {
    const [a, b] = await Promise.all([build(), build()]);
    expect(a.files.map((f) => f.path)).toEqual(["build.json", "film.json", ...[...(await run(compileProject(basic))).scenes.values()].map((s) => s.path)]);
    expect(a.files.map((f) => f.text)).toEqual(b.files.map((f) => f.text));
    expect(a.manifest).toMatchObject({ format: "tongue.build", version: 1, tongue: "0.1.0", project: "basic", film: "film.json", assets: { dir: "assets", files: ASSETS } });
    expect(a.files[1]?.text).toBe(formatFilmDoc(a.doc));
  });

  test("what film.json can't hold yet is refused with the clip and what to change", async () => {
    const film = basic.get("film.tsx") ?? "";
    const refused = async (text: string): Promise<string> => {
      const compiled = await run(compileProject(edited(basic, { "film.tsx": text })));
      const loaded = await run(loadProject(compiled, fileHost()));
      return (await failure(extractFilm(loaded))).message;
    };
    expect(await refused(film.replace('<Clip image={hero} duration={30} fit="contain" />', '<Clip id="note" duration={30}><div /></Clip>')))
      .toBe('Clip "note" is inline markup, which film.json can\'t hold; make it a scene in scenes/.');
    expect(await refused(film.replace('ease="glide" />', "ease={(t: number) => t} />")))
      .toBe('The push transition into "hero" has an ease given as a function; film.json takes a named ease (linear, glide, settle, snap, in, out, swift).');
    expect(await refused(film.replace('import { Clip, Film, Track, Transition } from "@tongue-core/film";', 'import { Clip, Film, scene, Track, Transition } from "@tongue-core/film";\nconst Local = scene({ name: "local", duration: 20, render: () => null });')
      .replace('<Clip image={hero} duration={30} fit="contain" />', "<Clip scene={Local} />")))
      .toBe('Clip "local" plays scene "local", which isn\'t one of the project\'s scenes; move it to scenes/local.tsx.');
    expect(await refused(film.replace('<Track id="sound">', "<Track>"))).toBe("Track 3 needs an id.");
  });
});
