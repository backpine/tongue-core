import { describe, expect, test } from "bun:test";
import { buildProject, clipAssets, decodeFilmDoc, filmDocProblems, openBuild, planFilmDoc, sceneFilmDoc, type FilmDoc, type TrackDoc } from "@tongue-core/project";
import { edited, failure, fileHost, fixture, readProject, run } from "./support.ts";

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

  test("narration's words end after they start, inside the clip, in order", () => {
    const sound = doc.tracks[2];
    const clip = sound?.clips[0];
    if (!sound || !clip || clip.kind !== "audio") throw new Error("fixture changed");
    const voiced: FilmDoc = { ...doc, tracks: [...doc.tracks.slice(0, 2), { ...sound, clips: [{ ...clip, voice: { words: [{ text: "a", start: 5, end: 3 }, { text: "b", start: 2, end: 100 }] } }] }] };
    expect(messages(voiced).filter((m) => m.includes("voice"))).toEqual([
      'tracks[2].clips[0].voice.words[0].end: "a" ends at 3, before it starts (5)',
      'tracks[2].clips[0].voice.words[1].end: "b" ends at 100, after the clip (60 frames)',
      'tracks[2].clips[0].voice.words[1].start: "b" starts at 2, before the word before it (5); words come in order',
    ]);
    const fine: FilmDoc = { ...doc, tracks: [...doc.tracks.slice(0, 2), { ...sound, clips: [{ ...clip, voice: { words: [{ text: "a", start: 0, end: 10 }, { text: "b", start: 12, end: 60 }] } }] }] };
    expect(filmDocProblems(fine)).toEqual([]);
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
    expect((await failure(sceneFilmDoc(opened.doc, opened.scenes, "nope"))).message).toBe('There is no scene "nope": scenes: card, hook, unused');
    expect((await failure(sceneFilmDoc(opened.doc, opened.scenes, "card", { line: 3 }))).message).toBe('Scene "card" doesn\'t take these props: props.line: expected text, got number 3');
  });
});

const files = readProject(fixture("basic"));
const film = (files.get("film.tsx") ?? "")
  .replace(`<Transition.Fade frames={8} />`, `<Transition.Dissolve frames={8} noise="ridged" size={120} edge="#ffb765" />`)
  .replace(`<Transition.Push frames={10} direction="up" ease="glide" />`, `<Transition.Dissolve frames={10} />`)
  .replace(`from={10} opacity={0.5} />`, `from={10} opacity={0.5} blend="overlay" />`)
  .replace(`fit="contain" />`, `fit="contain" blend="screen" />`)
  .replace(`id="card-one" />`, `id="card-one" blend="multiply" />`);
const assetsFile = (files.get("assets.ts") ?? "").replace(`font("assets/fonts/Inter.woff2")`, `font("assets/fonts/Inter.woff2", { italic: "assets/fonts/Inter-Italic.woff2" })`);
const project = edited(files, { "film.tsx": film, "assets.ts": assetsFile });
const made = await run(buildProject(project, fileHost(), { tongue: "0.1.0", assets: [] }));
const reopened = await run(openBuild(async (path) => {
  const file = made.files.find((f) => f.path === path);
  if (!file) throw new Error(`no ${path}`);
  return file.text;
}, fileHost()));


describe("the drawing features in film.json", () => {
  test("a build writes dissolves and blends, and they decode to themselves", async () => {
    const [first] = made.doc.tracks;
    const dissolves = first?.transitions.filter((t) => t.style === "dissolve") ?? [];
    expect(dissolves).toHaveLength(2);
    expect(dissolves[0]).toMatchObject({ style: "dissolve", noise: "ridged", size: 120, edge: "#ffb765" });
    expect(dissolves[1]).toMatchObject({ style: "dissolve", noise: "cloud", size: 220, edge: null });
    expect(first?.clips.find((c) => c.id === "card-one")).toMatchObject({ blend: "multiply" });
    expect(await run(decodeFilmDoc(JSON.parse(JSON.stringify(made.doc))))).toEqual(made.doc);
  });

  test("a normal clip leaves blend out, so older film.json files read the same", () => {
    const hook = made.doc.tracks[0]?.clips[0];
    expect(hook && "blend" in hook).toBe(false);
  });

  test("planning it gives the same dissolves and blends back", async () => {
    const plan = await run(planFilmDoc(reopened.doc, reopened.scenes));
    const [first, broll] = plan.tracks;
    expect(first?.transitions.map((t) => [t.style, t.dissolve.noise, t.dissolve.size, t.dissolve.edge])).toEqual([
      ["morph", "cloud", 220, null],
      ["dissolve", "ridged", 120, "#ffb765"],
      ["dissolve", "cloud", 220, null],
    ]);
    expect(first?.clips.map((c) => c.blend)).toEqual(["normal", "multiply", "normal", "screen"]);
    expect(broll?.clips[0]?.blend).toBe("overlay");
  });

  test("an italic file is listed as an asset, attached to its font", async () => {
    const fonts = made.doc.assets.filter((a) => a.kind === "font");
    expect(fonts).toContainEqual({ kind: "font", name: "inter-italic", source: "assets/fonts/Inter-Italic.woff2" });
    expect(fonts).toContainEqual({ kind: "font", name: "inter", source: "assets/fonts/Inter.woff2", italic: "inter-italic" });
    const plan = await run(planFilmDoc(reopened.doc, reopened.scenes));
    const inter = plan.assets.find((a) => a.kind === "font" && a.name === "inter");
    expect(inter?.kind === "font" ? inter.italic?.source : null).toBe("assets/fonts/Inter-Italic.woff2");
  });

  test("a bad blend in film.json is named at its path", async () => {
    const raw = JSON.parse(JSON.stringify(made.doc));
    raw.tracks[0].clips[1].blend = "difference";
    const e = await failure(decodeFilmDoc(raw));
    expect(e._tag === "DocError" ? e.problems.map((p) => p.path) : []).toContain("tracks[0].clips[1].blend");
  });
});
