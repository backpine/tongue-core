import { describe, expect, test } from "bun:test";
import { buildProject, clipAssets, decodeFilmDoc, filmDocProblems, openBuild, planFilmDoc, sceneFilmDoc, type FilmDoc, type TrackDoc } from "@tongue-core/project";
import { failure, fileHost, fixture, readProject, run } from "./support.ts";

// film.json on its own: decoding it, the checks that it holds together, and turning it back into
// a film (whole, or one scene of it).

const built = await run(buildProject(readProject(fixture("basic")), fileHost(), { tongue: "0.1.0", assets: [] }));
const doc = built.doc;
const main: TrackDoc = doc.tracks[0] ?? { id: "x", kind: "visual", clips: [], transitions: [] };
const withMain = (track: TrackDoc): FilmDoc => ({ ...doc, tracks: [track, ...doc.tracks.slice(1)] });
const opened = await run(openBuild(async (path) => {
  const file = built.files.find((f) => f.path === path);
  if (!file) throw new Error(`no ${path}`);
  return file.text;
}, fileHost()));
const messages = (d: FilmDoc) => filmDocProblems(d).map((p) => `${p.path}: ${p.message}`);

describe("decodeFilmDoc", () => {
  test("a built film.json decodes to itself", async () => {
    expect(await run(decodeFilmDoc(JSON.parse(JSON.stringify(doc))))).toEqual(doc);
  });

  test("names every problem with its shape at its path", async () => {
    const e = await failure(decodeFilmDoc({ ...JSON.parse(JSON.stringify(doc)), version: 2, tracks: [{ id: "Main", kind: "visual", clips: [{ kind: "gif" }], transitions: [] }] }));
    expect(e._tag).toBe("DocError");
    const paths = e._tag === "DocError" ? e.problems.map((p) => p.path) : [];
    expect(paths).toContain("version");
    expect(paths).toContain("tracks[0].id");
    expect(e.message).toStartWith("film.json isn't a version 1 film: ");
  });

  test("an edit that doesn't hold together is refused with what to change", async () => {
    const e = await failure(decodeFilmDoc(withMain({ ...main, clips: main.clips.map((c, i) => (i === 1 ? { ...c, start: 50, end: 81 } : c)) })));
    expect(e.message).toStartWith("film.json doesn't hold together: ");
  });
});

describe("filmDocProblems", () => {
  test("a built document has none", () => {
    expect(filmDocProblems(doc)).toEqual([]);
  });

  test("overlaps, times that don't add up, and references to nothing", () => {
    const [hook, one, two, hero] = main.clips;
    if (!hook || !one || !two || !hero || hook.kind !== "scene") throw new Error("fixture changed");
    expect(messages(withMain({ ...main, clips: [{ ...hook, scene: "nope", end: 61 }, { ...one, start: 50 }, two, { ...hero, kind: "image", asset: "missing", fit: "cover", opacity: 1 }] }))).toEqual([
      "tracks[0].clips[0].end: must be start + duration (60), not 61",
      "tracks[0].clips[0].scene: there is no scene \"nope\" in scenes",
      "tracks[0].clips[1].end: must be start + duration (81), not 91",
      "tracks[0].clips[1].start: clip \"card-one\" starts at 50, before \"hook\" ends (61); clips on one track can't overlap",
      "tracks[0].clips[3].asset: there is no image asset named \"missing\" in assets",
      "tracks[0].transitions[0]: \"card-one\" must start where \"hook\" ends (61) to transition from it, not at 50",
      "tracks[0].transitions[0].start: must be where \"card-one\" starts (50), not 60",
    ]);
  });

  test("transitions join neighbours on their track; ids don't repeat", () => {
    const [morph, fade] = main.transitions;
    if (!morph || !fade) throw new Error("fixture changed");
    const broll = doc.tracks[1];
    if (!broll) throw new Error("fixture changed");
    expect(messages({ ...doc, tracks: [{ ...main, transitions: [{ ...morph, to: "card-two" }, { ...fade, frames: 99, end: 190 }] }, { ...broll, id: "main" }, ...doc.tracks.slice(2)] })).toEqual([
      "tracks[1].id: two tracks are called \"main\"",
      "tracks[0].transitions[0]: joins \"hook\" and \"card-two\", which aren't next to each other on the track",
      "tracks[0].transitions[1].frames: lasts 99 frames, longer than \"card-two\" (32)",
    ]);
  });

  test("the film's length is the last clip's end plus the tail", () => {
    expect(messages({ ...doc, film: { ...doc.film, length: 10 } })).toEqual(["film.length: must be the last clip's end plus the tail, rounded up (159), not 10"]);
  });
});

describe("clipAssets", () => {
  test("a media clip needs its file; a scene clip what its scene declares, its props name and its kit names", () => {
    const needs = clipAssets(doc);
    expect(needs.get("kitchen")).toEqual([{ kind: "video", name: "kitchen" }]);
    expect(needs.get("hero")).toEqual([{ kind: "image", name: "hero" }]);
    expect(needs.get("hook")).toEqual([{ kind: "font", name: "inter" }, { kind: "image", name: "hero" }, { kind: "video", name: "kitchen" }, { kind: "audio", name: "tone" }]);
    // With nothing declared, what the props and the kit name is still found, through their schemas.
    const bare: FilmDoc = { ...doc, scenes: doc.scenes.map((s) => ({ ...s, assets: [] })) };
    expect(clipAssets(bare).get("hook")).toEqual([{ kind: "image", name: "hero" }, { kind: "font", name: "inter" }]);
    expect(clipAssets(bare).get("card-one")).toEqual([{ kind: "font", name: "inter" }]);
  });

  test("the kit comes with its JSON Schema", () => {
    expect(doc.kitSchema).toMatchObject({ type: "object", properties: { fonts: { type: "object", properties: { display: { "x-tongue-asset": "font" } } } } });
  });
});

describe("back to a film", () => {
  test("openBuild reads build.json, film.json and every scene bundle", () => {
    expect(opened.manifest.project).toBe("basic");
    expect([...opened.scenes.keys()]).toEqual(["card", "hook", "unused"]);
    expect(opened.doc).toEqual(doc);
  });

  test("planning it gives the film film.json describes", async () => {
    const plan = await run(planFilmDoc(opened.doc, opened.scenes));
    expect(plan.tracks.map((t) => [t.id, t.clips.map((c) => [c.id, c.start, c.end])])).toEqual(doc.tracks.map((t) => [t.id, t.clips.map((c) => [c.id, c.start, c.end])]));
    expect(plan.length).toBe(doc.film.length);
    const hook = plan.tracks[0]?.clips[0];
    expect(hook?.source.kind === "scene" ? hook.source.instance.props : null).toMatchObject({ headline: "Fixed fast." });
    expect(hook?.origin).toEqual({ file: "film.tsx", line: 11 });
  });

  test("a bundle that isn't the one film.json was built with is refused", async () => {
    const e = await failure(openBuild(async (path) => {
      const file = built.files.find((f) => f.path === path);
      if (!file) throw new Error(`no ${path}`);
      return path.startsWith("scenes/hook.") ? file.text.replace("Fixed", "Broken") + "\n// edited\n" : file.text;
    }, fileHost()));
    expect(e.message).toMatch(/^scenes\/hook\.[0-9a-f]{12}\.js isn't the bundle film\.json was built with/);
  });

  test("props a scene rejects are named at their path", async () => {
    const hook = main.clips[0];
    if (!hook || hook.kind !== "scene") throw new Error("fixture changed");
    const e = await failure(planFilmDoc(withMain({ ...main, clips: [{ ...hook, props: { headline: 3, photo: "nope" } }, ...main.clips.slice(1)] }), opened.scenes));
    expect(e._tag === "DocError" ? e.problems : []).toEqual([
      { path: "tracks[0].clips[0].props.photo", message: "there is no image named \"nope\"" },
    ]);
  });

  test("one scene on its own: its clip's props by default, or the ones given", async () => {
    const card = await run(sceneFilmDoc(opened.doc, opened.scenes, "card"));
    expect(card.tracks).toEqual([{ id: "scene", kind: "visual", clips: [{ kind: "scene", id: "card", scene: "card", props: { line: "a" }, start: 0, duration: 31, end: 31, opacity: 1, origin: null }], transitions: [] }]);
    expect(card.film.length).toBe(31);
    const longer = await run(sceneFilmDoc(opened.doc, opened.scenes, "card", { line: "a longer line" }));
    expect(longer.film.length).toBe(43);
    expect((await run(planFilmDoc(longer, opened.scenes))).length).toBe(43);
    expect((await failure(sceneFilmDoc(opened.doc, opened.scenes, "nope"))).message).toBe('There is no such scene: scenes: no scene "nope" (scenes: card, hook, unused)');
    expect((await failure(sceneFilmDoc(opened.doc, opened.scenes, "card", { line: 3 }))).message).toBe('Scene "card" doesn\'t take these props: props.line: expected text, got number 3');
  });
});
