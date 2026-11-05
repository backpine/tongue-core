import { describe, expect, test } from "bun:test";
import { audio, Clip, describePlan, Film, FilmError, image, planFilm, scene, summarizePlan, t, Track, Transition, video, voiceover } from "@tongue-core/film";
import { jsxDEV } from "@tongue-core/film/jsx-dev-runtime";
import { sourceSeconds, trackAt } from "@tongue-core/film/model";

const brand = t.kit({ ink: t.color() });
const Title = scene({ name: "title", kit: brand, props: { text: t.string() }, duration: 60, keys: ["title", "logo"], render: ({ text }) => <h1 morph="title">{text}</h1> });
const Card = scene({ name: "card", kit: brand, props: { frames: t.number() }, duration: ({ frames }) => frames, keys: ["title"], render: () => <div morph="title" /> });
const Plain = scene({ name: "plain", duration: 30, keys: ["other"], render: () => <div /> });
const broll = video("assets/broll.mp4");
const bed = audio("assets/bed.mp3");
const still = image("assets/still.jpg");
const kit = { ink: "#101010" };
const film = (children: Parameters<typeof Film>[0]["children"], extra: Partial<Parameters<typeof Film>[0]> = {}) =>
  <Film width={1920} height={1080} fps={30} kit={kit} {...extra}>{children}</Film>;

describe("planFilm: placement", () => {
  test("clips follow each other on a track; lengths come from the scene, duration or until", () => {
    const plan = planFilm(film(
      <Track id="main">
        <Clip scene={Title} props={{ text: "Hi" }} />
        <Clip scene={Card} props={{ frames: 45 }} id="card" />
        <Clip duration={20}><div /></Clip>
        <Clip scene={Plain} until={200} />
      </Track>,
    ));
    expect(plan.tracks[0]?.clips.map((c) => [c.id, c.start, c.end])).toEqual([["main-1", 0, 60], ["card", 60, 105], ["main-3", 105, 125], ["main-4", 125, 200]]);
    expect(plan.length).toBe(200);
    expect(plan.background).toEqual({ r: 0, g: 0, b: 0, a: 1 });
  });

  test("explicit starts, tracks stacking, the tail", () => {
    const plan = planFilm(film([
      <Track id="main"><Clip scene={Title} props={{ text: "a" }} /></Track>,
      <Track id="overlay"><Clip from={30} duration={100}><div /></Clip></Track>,
    ], { tail: 12 }));
    expect(plan.tracks.map((t) => [t.id, t.index, t.kind])).toEqual([["main", 0, "visual"], ["overlay", 1, "visual"]]);
    expect(plan.length).toBe(142);
  });

  test("clips on one track may not overlap; ids must be unique", () => {
    expect(() => planFilm(film(<Track><Clip scene={Plain} /><Clip scene={Plain} from={10} /></Track>))).toThrow("clips on one track can't overlap");
    expect(() => planFilm(film(<Track><Clip scene={Plain} id="x" /><Clip scene={Plain} id="x" /></Track>))).toThrow('Two clips are called "x"');
    expect(() => planFilm(film([<Track id="a"><Clip scene={Plain} /></Track>, <Track id="a"><Clip scene={Plain} /></Track>]))).toThrow('Two tracks are called "a"');
  });

  test("a clip needs a length, and only one way of giving it", () => {
    expect(() => planFilm(film(<Track><Clip><div /></Clip></Track>))).toThrow('has no length of its own: give it `duration` (frames) or `until`');
    expect(() => planFilm(film(<Track><Clip image={still} /></Track>))).toThrow("has no length of its own");
    expect(() => planFilm(film(<Track><Clip scene={Plain} duration={10} until={20} /></Track>))).toThrow("both duration and until");
  });
});

describe("planFilm: props and kits", () => {
  test("bad props name the clip and the field", () => {
    expect(() => planFilm(film(<Track><Clip scene={Card} props={{ frames: 45 }} id="ok" /><Clip scene={Title} id="bad" props={{ text: "x" }} /></Track>, { kit: {} })))
      .toThrow('Clip "ok": The kit scene "card" needs: ink: is missing (expected a color)');
  });

  test("the film's kit must fit every scene that declares one; scenes without a kit ignore it", () => {
    expect(planFilm(film(<Track><Clip scene={Plain} /></Track>)).length).toBe(30);
    const noKit = <Film width={100} height={100} fps={30}><Track><Clip scene={Title} props={{ text: "x" }} /></Track></Film>;
    expect(() => planFilm(noKit)).toThrow('The kit scene "title" needs: expected a kit with ink, got nothing');
  });
});

describe("planFilm: transitions", () => {
  test("a transition overlaps the start of the arriving clip, and morphs report shared keys", () => {
    const plan = planFilm(film(
      <Track id="main">
        <Clip scene={Title} props={{ text: "a" }} id="a" />
        <Transition.Morph frames={20} />
        <Clip scene={Card} props={{ frames: 60 }} id="b" />
        <Transition.Wipe frames={10} direction="up" />
        <Clip scene={Title} props={{ text: "c" }} id="c" />
      </Track>,
    ));
    const [morph, wipe] = plan.tracks[0]?.transitions ?? [];
    expect(morph).toMatchObject({ style: "morph", from: "a", to: "b", start: 60, end: 80, sharedKeys: ["title"] });
    expect(wipe).toMatchObject({ style: "wipe", direction: "up", from: "b", to: "c", start: 120, end: 130, sharedKeys: null });
    expect(plan.warnings).toEqual([]);
  });

  test("morphs without shared keys warn; transitions must sit between adjacent clips", () => {
    const plan = planFilm(<Film width={100} height={100} fps={30}><Track><Clip scene={Plain} id="p" /><Transition.Morph frames={5} /><Clip scene={Plain} id="q" /></Track></Film>);
    expect(plan.warnings).toEqual([]);
    const keyed = planFilm(film(<Track><Clip scene={Title} props={{ text: "a" }} id="t" /><Transition.Morph /><Clip duration={30}><div /></Clip></Track>));
    expect(keyed.warnings).toEqual([]);
    expect(() => planFilm(film(<Track><Transition.Fade /><Clip scene={Card} props={{ frames: 30 }} /></Track>))).toThrow("comes before any clip");
    expect(() => planFilm(film(<Track><Clip scene={Card} props={{ frames: 30 }} /><Transition.Fade /></Track>))).toThrow("ends with a transition");
    expect(() => planFilm(film(<Track><Clip scene={Card} props={{ frames: 30 }} /><Transition.Fade /><Clip scene={Card} props={{ frames: 30 }} from={50} /></Track>))).toThrow("needs it to start right where");
    expect(() => planFilm(film(<Track><Clip scene={Card} props={{ frames: 30 }} /><Transition.Fade frames={40} /><Clip scene={Card} props={{ frames: 30 }} /></Track>))).toThrow("longer than the clip");
  });

  test("a morph between scenes whose keys don't meet warns that it will crossfade", () => {
    const Other = scene({ name: "other", kit: brand, duration: 30, keys: ["nothing"], render: () => null });
    const plan = planFilm(film(<Track><Clip scene={Card} props={{ frames: 30 }} id="x" /><Transition.Morph frames={10} /><Clip scene={Other} id="y" /></Track>));
    expect(plan.warnings[0]).toContain('The morph from "x" to "y" has no shared keys');
  });
});

describe("planFilm: media and audio", () => {
  test("video clips: trim and speed set the length; without `out` the length or media info decides", () => {
    const plan = planFilm(film(
      <Track id="broll">
        <Clip video={broll} in={2} out={6} speed={2} id="fast" />
        <Clip video={broll} in={1} duration={60} id="sized" />
        <Clip video={broll} in={3} freeze duration={30} id="held" />
      </Track>,
    ));
    const clips = plan.tracks[0]?.clips ?? [];
    expect(clips.map((c) => [c.id, c.start, c.end])).toEqual([["fast", 0, 60], ["sized", 60, 120], ["held", 120, 150]]);
    const sized = clips[1]?.source;
    expect(sized?.kind === "video" ? sized.out : null).toBe(3);
    expect(() => planFilm(film(<Track><Clip video={broll} in={1} /></Track>))).toThrow("`out` (seconds into the file)");
    const known = planFilm(film(<Track><Clip video={broll} in={1} /></Track>), { media: { duration: () => 11 } });
    expect(known.tracks[0]?.clips[0]?.end).toBe(300);
    expect(() => planFilm(film(<Track><Clip video={broll} in={1} out={20} /></Track>), { media: { duration: () => 11 } })).toThrow("is only 11.00 s long");
    expect(() => planFilm(film(<Track><Clip video={broll} out={2} speed={0} /></Track>))).toThrow("speed 0");
  });

  test("audio and voice clips make audio tracks; a track can't mix kinds", () => {
    const vo = voiceover({ audio: audio("assets/voice.mp4"), transcript: { words: [{ text: "hello", start: 1, end: 1.5 }] }, fps: 30, from: 1, to: 3 });
    const plan = planFilm(film([
      <Track id="main"><Clip scene={Title} props={{ text: "x" }} /></Track>,
      <Track id="voice"><Clip voice={vo} gain={-2} /></Track>,
      <Track id="music"><Clip audio={bed} out={4} fadeIn={15} /></Track>,
    ]));
    expect(plan.tracks.map((t) => t.kind)).toEqual(["visual", "audio", "audio"]);
    const source = plan.tracks[1]?.clips[0]?.source;
    expect(source).toMatchObject({ kind: "audio", in: 1, out: 3, gain: -2 });
    expect(source?.kind === "audio" ? source.voice?.words.map((w) => w.text) : null).toEqual(["hello"]);
    expect(plan.length).toBe(120);
    expect(() => planFilm(film(<Track><Clip scene={Plain} /><Clip audio={bed} out={1} /></Track>))).toThrow("mixes visual and audio clips");
    expect(() => planFilm(film(<Track><Clip audio={bed} out={1} /><Transition.Fade /><Clip audio={bed} out={1} /></Track>))).toThrow("join audio clips with fadeIn/fadeOut");
  });

  test("the film's assets are every declared asset, plus any a clip plays", () => {
    const plan = planFilm(film(<Track><Clip image={still} duration={10} /></Track>));
    expect(plan.assets.map((a) => `${a.kind}:${a.name}`)).toEqual(expect.arrayContaining(["video:broll", "audio:bed", "image:still"]));
  });
});

describe("structure errors", () => {
  test("only Film → Track → Clip", () => {
    expect(() => planFilm(<div />)).toThrow(FilmError);
    expect(() => planFilm(<div />)).toThrow("default export must be <Film>");
    expect(() => planFilm(film(<Clip scene={Plain} />))).toThrow("<Film> can only hold <Track>s, not <clip>");
    expect(() => planFilm(film(<Track><div /></Track>))).toThrow("can only hold <Clip> and transitions, not <element>");
    expect(() => planFilm(film(<Track>hello</Track>))).toThrow("can't sit directly in the timeline");
    expect(() => planFilm(film(<Track />))).toThrow("at least one clip");
    expect(() => planFilm(<Film width={0} height={10} fps={30}><Track><Clip scene={Plain} /></Track></Film>)).toThrow("whole pixels");
    expect(() => planFilm(film(<Track><Clip scene={Plain} /></Track>, { background: "teal" }))).toThrow('background "teal" is not a color');
  });

  test("components that return tracks and clips are expanded", () => {
    const Main = () => <Track id="main"><Clip scene={Card} props={{ frames: 10 }} /></Track>;
    expect(planFilm(film(<Main />)).tracks[0]?.id).toBe("main");
  });
});

describe("frames", () => {
  const plan = planFilm(film([
    <Track id="main">
      <Clip scene={Title} props={{ text: "a" }} id="a" />
      <Transition.Fade frames={20} ease="linear" />
      <Clip scene={Card} props={{ frames: 40 }} id="b" />
    </Track>,
    <Track id="broll"><Clip video={broll} in={2} out={4} speed={0.5} from={10} id="slow" /></Track>,
  ]));
  const main = plan.tracks[0];
  test("a track shows a clip, two clips in a transition, or nothing", () => {
    if (!main) throw new Error("no track");
    expect(trackAt(main, 10)).toMatchObject({ kind: "clip", local: 10 });
    const mid = trackAt(main, 70);
    expect(mid.kind).toBe("transition");
    if (mid.kind === "transition") {
      expect([mid.from.id, mid.to.id, mid.fromLocal, mid.toLocal, mid.elapsed, mid.progress]).toEqual(["a", "b", 70, 10, 10, 0.5]);
    }
    expect(trackAt(main, 85)).toMatchObject({ kind: "clip", local: 25 });
    expect(trackAt(main, 100)).toEqual({ kind: "empty" });
  });

  test("source time follows trim, speed, reverse and freeze", () => {
    const clip = plan.tracks[1]?.clips[0];
    if (!clip || clip.source.kind !== "video") throw new Error("no video clip");
    expect([clip.start, clip.end]).toEqual([10, 130]);
    expect(sourceSeconds(clip.source, 0, 30)).toBe(2);
    expect(sourceSeconds(clip.source, 60, 30)).toBe(3);
    expect(sourceSeconds(clip.source, 500, 30)).toBe(4);
    expect(sourceSeconds({ ...clip.source, reverse: true }, 60, 30)).toBe(3);
    expect(sourceSeconds({ ...clip.source, reverse: true }, 0, 30)).toBe(4);
    expect(sourceSeconds({ ...clip.source, freeze: true }, 60, 30)).toBe(2);
  });

  test("the plan reads as text and as JSON", () => {
    const text = describePlan(plan);
    expect(text).toContain("film 1920×1080 at 30 fps, 130 frames (4.33 s)");
    expect(text).toContain("↳ fade 20f");
    expect(text).toContain("slow: video broll 2.00–4.00 s ×0.5");
    const summary = summarizePlan(plan);
    expect(summary.tracks[0]?.transitions[0]).toEqual({ style: "fade", from: "a", to: "b", start: 60, end: 80, sharedKeys: null });
    expect(JSON.parse(JSON.stringify(summary))).toEqual(summary);
  });
});

describe("planFilm: stable ids", () => {
  const stable = { stableIds: true };

  test("a clip without an id takes its scene's or asset's name when no other clip would", () => {
    const plan = planFilm(film([
      <Track id="main"><Clip scene={Title} props={{ text: "a" }} /><Clip scene={Plain} id="outro" /></Track>,
      <Track id="broll"><Clip video={broll} out={2} /></Track>,
    ]), stable);
    expect(plan.tracks.flatMap((t) => t.clips.map((c) => c.id))).toEqual(["title", "outro", "broll"]);
  });

  test("never a position: two clips of one scene need ids, and so does an inline clip", () => {
    expect(() => planFilm(film(<Track id="main"><Clip scene={Plain} /><Clip scene={Plain} /></Track>), stable)).toThrow('2 clips play scene "plain" without an id; give each one an id.');
    expect(() => planFilm(film(<Track id="main"><Clip duration={10}><div /></Clip></Track>), stable)).toThrow('A clip of inline markup on track "main" needs an id');
    expect(() => planFilm(film(<Track id="main"><Clip scene={Plain} /><Clip scene={Title} props={{ text: "a" }} id="plain" /></Track>), stable)).toThrow('"plain" is another clip\'s');
  });

  test("tracks need ids, and ids are lowercase words", () => {
    expect(() => planFilm(film(<Track><Clip scene={Plain} /></Track>), stable)).toThrow("Track 1 needs an id.");
    expect(() => planFilm(film(<Track id="Main"><Clip scene={Plain} /></Track>), stable)).toThrow('The track id "Main" must be lowercase letters');
    expect(() => planFilm(film(<Track id="main"><Clip scene={Plain} id="Clip_1" /></Track>), stable)).toThrow('The clip id "Clip_1" must be lowercase letters');
  });

  test("without stable ids, positions fill in as before", () => {
    const plan = planFilm(film(<Track><Clip scene={Plain} /><Clip scene={Plain} /></Track>));
    expect(plan.tracks[0]?.clips.map((c) => c.id)).toEqual(["track-1-1", "track-1-2"]);
  });
});

describe("planFilm: what film.json is made from", () => {
  test("each clip keeps its length and its scene's checked props", () => {
    const plan = planFilm(film(
      <Track id="main">
        <Clip scene={Title} props={{ text: "a" }} id="a" />
        <Transition.Fade frames={12} />
        <Clip scene={Card} props={{ frames: 45 }} id="b" />
      </Track>,
    ), { stableIds: true });
    const [a, b] = plan.tracks[0]?.clips ?? [];
    expect([a?.start, a?.duration, a?.end, b?.start, b?.duration, b?.end]).toEqual([0, 60, 60, 60, 45, 105]);
    expect(a?.source.kind === "scene" ? a.source.instance.props : null).toEqual({ text: "a" });
    expect(plan.tail).toBe(0);
  });

  test("a scene given no props was given {}", () => {
    const plan = planFilm(film(<Track id="main"><Clip scene={Plain} /></Track>));
    const clip = plan.tracks[0]?.clips[0];
    expect(clip?.source.kind === "scene" ? clip.source.instance.props : null).toEqual({});
  });

  test("clips and transitions written with development JSX know their file and line", () => {
    // What a development build of `film.tsx` calls (the project compiler emits jsxDEV).
    const at = (lineNumber: number) => ({ fileName: "film.tsx", lineNumber });
    const value = jsxDEV(Film, { width: 100, height: 100, fps: 30, children: jsxDEV(Track, {
      id: "main",
      children: [
        jsxDEV(Clip, { scene: Plain, id: "a" }, undefined, false, at(4)),
        jsxDEV(Transition.Fade, { frames: 5 }, undefined, false, at(5)),
        jsxDEV(Clip, { scene: Plain, id: "b" }, undefined, false, at(6)),
      ],
    }, undefined, true, at(3)) }, undefined, false, at(2));
    const plan = planFilm(value, { stableIds: true });
    const track = plan.tracks[0];
    expect(track?.clips.map((c) => c.origin)).toEqual([{ file: "film.tsx", line: 4 }, { file: "film.tsx", line: 6 }]);
    expect(track?.transitions[0]?.origin).toEqual({ file: "film.tsx", line: 5 });
    // Production JSX passes no source, so there is none.
    expect(planFilm(film(<Track id="main"><Clip scene={Plain} /></Track>)).tracks[0]?.clips[0]?.origin).toBeNull();
  });
});
