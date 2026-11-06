import { describe, expect, test } from "bun:test";
import { Clip, Film, image, planFilm, scene, Track, Transition, Typing, video, type Child, type Node } from "@tongue-core/film";
import { encodeQoi } from "../src/assets/codecs/qoi.ts";
import type { LoadedAssets } from "../src/assets/store.ts";
import { busWindow, limitAudio, mix, mixWindow, SAMPLE_RATE } from "../src/audio/mix.ts";
import { FilmRenderer } from "../src/render/renderer.ts";
import { collectSounds } from "../src/render/sounds.ts";
import { fontLibrary } from "./helpers.ts";

// Whole films, rendered small: what each track, transition and kind of clip puts on screen.

const W = 192, H = 108;
const solid = (r: number, g: number, b: number, w = 4, h = 4) => encodeQoi({ width: w, height: h, data: Uint8Array.from({ length: w * h * 4 }, (_, i) => [r, g, b, 255][i % 4] ?? 255) });
const swatch = image("render-swatch.png");
const footage = video("render-footage.mp4");
const big = video("render-big.mp4");

// A 2×1 poster: red on the left, blue on the right.
const halves = encodeQoi({ width: 2, height: 1, data: Uint8Array.from([255, 0, 0, 255, 0, 0, 255, 255]) });

function assets(withPoster = false): LoadedAssets {
  return {
    fonts: fontLibrary(),
    images: new Map([["render-swatch", { qoi: solid(0, 200, 0), width: 4, height: 4 }]]),
    audio: new Map(),
    videos: new Map([
      ["render-footage", { info: { width: 160, height: 90, fps: 30, frames: 300, duration: 10 }, poster: withPoster ? { qoi: solid(250, 250, 0), width: 4, height: 4 } : null }],
      ["render-big", { info: { width: 1920, height: 1080, fps: 30, frames: 300, duration: 10 }, poster: withPoster ? { qoi: halves, width: 2, height: 1 } : null }],
    ]),
  };
}

const fill = (color: string, children?: Child): Child => <div style={{ width: "100%", height: "100%", background: color, position: "relative" }}>{children}</div>;
const film = (...tracks: ReadonlyArray<Node>) => <Film width={W} height={H} fps={30} background="#000000">{tracks}</Film>;

async function rendered(markup: Node, frame: number, options: { readonly poster?: boolean; readonly video?: { frame(): Uint8Array | null } } = {}) {
  const renderer = await FilmRenderer.create(planFilm(markup), assets(options.poster));
  renderer.render(frame, { video: options.video ? { frame: () => options.video?.frame() ?? null } : undefined });
  const rgba = renderer.rgba8();
  return { renderer, rgba, px: (x: number, y: number) => [...rgba.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)] };
}

const near = (got: ReadonlyArray<number>, want: ReadonlyArray<number>, tolerance = 3) =>
  got.length === want.length && got.every((v, i) => Math.abs(v - (want[i] ?? 0)) <= tolerance);

describe("composing tracks", () => {
  const twoClips = (transition: Node) => film(
    <Track>
      <Clip duration={30}>{fill("#ff0000")}</Clip>
      {transition}
      <Clip duration={30}>{fill("#0000ff", <div style={{ position: "absolute", left: 0, top: 0, width: 20, height: H, background: "#ffffff" }} />)}</Clip>
    </Track>,
  );

  test("one clip, then the next", async () => {
    const plain = film(<Track><Clip duration={30}>{fill("#ff0000")}</Clip><Clip duration={30}>{fill("#0000ff")}</Clip></Track>);
    expect((await rendered(plain, 10)).px(50, 50)).toEqual([255, 0, 0]);
    expect((await rendered(plain, 40)).px(50, 50)).toEqual([0, 0, 255]);
    expect((await rendered(plain, 70)).px(50, 50)).toEqual([0, 0, 0]);
  });

  test("fade: the two clips blend by the transition's progress", async () => {
    const { px } = await rendered(twoClips(<Transition.Fade frames={10} ease="linear" />), 35);
    expect(near(px(100, 50), [128, 0, 127])).toBe(true);
  });

  test("wipe: the arriving clip is revealed where the edge has passed, without moving", async () => {
    const { px } = await rendered(twoClips(<Transition.Wipe frames={10} ease="linear" direction="left" />), 35);
    expect(px(40, 50)).toEqual([255, 0, 0]);
    expect(px(100, 50)).toEqual([0, 0, 255]);
  });

  test("push: the arriving clip slides in, its own content with it", async () => {
    const { px } = await rendered(twoClips(<Transition.Push frames={10} ease="linear" direction="left" />), 35);
    expect(px(40, 50)).toEqual([255, 0, 0]);
    expect(px(100, 50)).toEqual([255, 255, 255]); // the white bar at B's left edge, 96 px in
    expect(px(150, 50)).toEqual([0, 0, 255]);
  });

  test("morph: a keyed element travels between the two clips", async () => {
    const Left = scene({ name: "left", duration: 30, keys: ["dot"], render: () => fill("#000000", <div morph="dot" style={{ position: "absolute", left: 10, top: 44, width: 20, height: 20, background: "#ffffff" }} />) });
    const Right = scene({ name: "right", duration: 30, keys: ["dot"], render: () => fill("#000000", <div morph="dot" style={{ position: "absolute", left: 162, top: 44, width: 20, height: 20, background: "#ffffff" }} />) });
    const markup = film(<Track><Clip scene={Left} /><Transition.Morph frames={20} ease="linear" others={{ exit: "none", enter: "none" }} /><Clip scene={Right} /></Track>);
    const { px } = await rendered(markup, 40);
    expect(px(96, 54)).toEqual([255, 255, 255]);
    expect(px(20, 54)).toEqual([0, 0, 0]);
  });

  test("upper tracks draw over lower ones, with the clip's opacity", async () => {
    const markup = film(
      <Track><Clip duration={30}>{fill("#ff0000")}</Clip></Track>,
      <Track><Clip duration={30} opacity={0.5}>{fill("#ffffff")}</Clip></Track>,
    );
    expect(near((await rendered(markup, 5)).px(50, 50), [255, 128, 128])).toBe(true);
  });
});

describe("media clips", () => {
  test("an image clip fills the frame", async () => {
    expect((await rendered(film(<Track><Clip image={swatch} duration={10} /></Track>), 0)).px(10, 10)).toEqual([0, 200, 0]);
  });

  test("a video clip shows its frame, else its poster, else a placeholder", async () => {
    const markup = film(<Track><Clip video={footage} in={2} out={4} speed={2} /></Track>);
    expect((await rendered(markup, 5, { video: { frame: () => solid(255, 0, 255) } })).px(10, 10)).toEqual([255, 0, 255]);
    expect((await rendered(markup, 5, { poster: true })).px(10, 10)).toEqual([250, 250, 0]);
    const placeholder = (await rendered(markup, 5)).px(10, 10);
    expect(placeholder.every((v) => v > 20 && v < 80)).toBe(true);
  });

  test("posters and the placeholder are drawn whole, whatever the video's size", async () => {
    const markup = film(<Track><Clip video={big} in={0} out={2} /></Track>);
    const poster = await rendered(markup, 5, { poster: true });
    expect(near(poster.px(10, 54), [255, 0, 0], 40)).toBe(true);
    expect(near(poster.px(W - 10, 54), [0, 0, 255], 40)).toBe(true);
    // The placeholder's play mark sits in the middle of the frame.
    expect((await rendered(markup, 5)).px(W / 2, H / 2).every((v) => v > 150)).toBe(true);
  });

  test("two clips of one video show their own frames at once", async () => {
    const markup = film(
      <Track>
        <Clip video={footage} in={0} out={1} />
        <Transition.Wipe frames={20} direction="left" />
        <Clip video={footage} in={5} out={6} />
      </Track>,
    );
    // The file's first 100 frames are red, the rest blue: mid-wipe, the first clip (near frame 30)
    // is red and the second (near frame 160) is blue.
    const video = { frame: (_asset: unknown, index: number) => (index < 100 ? solid(255, 0, 0) : solid(0, 0, 255)) };
    const renderer = await FilmRenderer.create(planFilm(markup), assets());
    renderer.render(40, { video });
    const rgba = renderer.rgba8();
    const at = (x: number) => [...rgba.subarray((54 * W + x) * 4, (54 * W + x) * 4 + 3)].join(",");
    expect(new Set([at(5), at(W - 5)])).toEqual(new Set(["255,0,0", "0,0,255"]));
  });

  test("the renderer says which video frames a film frame needs", async () => {
    const { renderer } = await rendered(film(<Track><Clip video={footage} in={2} out={4} speed={2} /></Track>), 0);
    expect(renderer.videoFramesAt(15).map((r) => r.frame)).toEqual([90]); // 2 s + 15 frames × 2
  });
});

describe("determinism and sound", () => {
  test("the same frame renders to the same bytes", async () => {
    const markup = film(<Track><Clip duration={30}>{fill("linear-gradient(90deg, #102030 0%, #f0c060 100%)", <div style={{ position: "absolute", left: 40, top: 30, width: 90, height: 40, borderRadius: 12, background: "#ffffff", boxShadow: "0 8px 20px rgba(0,0,0,0.5)" }} />)}</Clip></Track>);
    const a = await rendered(markup, 12);
    const b = await rendered(markup, 12);
    expect(Buffer.from(a.rgba).equals(Buffer.from(b.rgba))).toBe(true);
  });

  test("typing sounds land at film frames, where the clip is", () => {
    const Typer = scene({ name: "typer", duration: 40, render: () => <Typing at={0} cps={10} keys>abc</Typing> });
    const sounds = collectSounds(planFilm(film(<Track><Clip duration={30}><div /></Clip><Clip scene={Typer} /></Track>)));
    expect(sounds.map((s) => s.kind)).toEqual(["key", "key", "key"]);
    expect(sounds.every((s) => s.at >= 30 && s.at < 70)).toBe(true);
  });

  test("audio clips mix with gain and fades; speed keeps the pitch", () => {
    const seconds = 2;
    const tone = Float32Array.from({ length: SAMPLE_RATE * seconds }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / SAMPLE_RATE));
    const pcm = { sampleRate: SAMPLE_RATE, channels: [tone] };
    const out = mix({ frames: 30, fps: 30, sounds: [], clips: [{ pcm, start: 0, end: 30, in: 0, speed: 2, gain: 0, fadeIn: 0, fadeOut: 0 }] });
    const left = out.channels[0] ?? new Float32Array(0);
    expect(left.length).toBe(SAMPLE_RATE);
    let crossings = 0;
    for (let i = 1; i < left.length; i++) if ((left[i - 1] ?? 0) < 0 && (left[i] ?? 0) >= 0) crossings++;
    expect(crossings).toBeGreaterThan(410); // still about 440 Hz, not 880
    expect(crossings).toBeLessThan(470);
    const quiet = mix({ frames: 30, fps: 30, sounds: [], clips: [{ pcm, start: 0, end: 30, in: 0, speed: 1, gain: -20, fadeIn: 15, fadeOut: 0 }] });
    const q = quiet.channels[0] ?? new Float32Array(0);
    expect(Math.max(...q.subarray(SAMPLE_RATE / 2))).toBeCloseTo(0.05, 2);
    expect(Math.abs(q[10] ?? 1)).toBeLessThan(0.001);
  });

  test("a window of the mix is exactly that part of the whole mix, keys and clips alike", () => {
    const Typer = scene({ name: "typer", duration: 120, render: () => <Typing at={0} cps={12} keys>windows of sound</Typing> });
    const plan = planFilm(film(<Track><Clip scene={Typer} /></Track>));
    const tone = Float32Array.from({ length: SAMPLE_RATE * 5 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 330 * i) / SAMPLE_RATE));
    const clips = [{ pcm: { sampleRate: SAMPLE_RATE, channels: [tone] }, start: 10, end: 100, in: 0.5, speed: 1, gain: -3, fadeIn: 12, fadeOut: 20 }];
    const whole = mix({ frames: plan.length, fps: plan.fps, clips, sounds: collectSounds(plan) });
    const windows: ReadonlyArray<readonly [number, number]> = [[0, 40], [37, 81], [80, 120]];
    for (const [from, to] of windows) {
      // Sounds from a few frames before the window still ring into it.
      const part = mixWindow({ fps: plan.fps, clips, sounds: collectSounds(plan, { from: from - 4, to }), from, to });
      const at = Math.round((from / plan.fps) * SAMPLE_RATE);
      const left = part.channels[0] ?? new Float32Array(0);
      expect(left.length).toBe(Math.ceil((to / plan.fps) * SAMPLE_RATE) - at);
      expect(Buffer.from(left.buffer).equals(Buffer.from((whole.channels[0] ?? new Float32Array(0)).slice(at, at + left.length).buffer))).toBe(true);
    }
  });

  test("the mix is its bus through the limiter, and stems mixed apart add up to the same bus", () => {
    const Typer = scene({ name: "typer", duration: 90, render: () => <Typing at={0} cps={12} keys>stems and buses</Typing> });
    const plan = planFilm(film(<Track><Clip scene={Typer} /></Track>));
    const tone = (hz: number) => ({ sampleRate: SAMPLE_RATE, channels: [Float32Array.from({ length: SAMPLE_RATE * 3 }, (_, i) => 0.6 * Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE))] });
    const voice = { pcm: tone(220), start: 0, end: 60, in: 0, speed: 1, gain: 0, fadeIn: 4, fadeOut: 4 };
    const music = { pcm: tone(330), start: 30, end: 90, in: 0.2, speed: 1, gain: -2, fadeIn: 0, fadeOut: 10 };
    const sounds = collectSounds(plan);
    const input = { fps: plan.fps, clips: [voice, music], sounds, from: 0, to: plan.length };
    const bytes = (a: Float32Array | undefined) => Buffer.from((a ?? new Float32Array(0)).buffer);
    // Byte for byte what mixWindow always made.
    const limited = limitAudio(busWindow(input));
    const mixed = mixWindow(input);
    expect(bytes(limited.channels[0]).equals(bytes(mixed.channels[0]))).toBe(true);
    expect(bytes(limited.channels[1]).equals(bytes(mixed.channels[1]))).toBe(true);
    // Loud enough that the limiter acts: the bus goes past what the mix lets through.
    const bus = busWindow(input);
    expect(Math.max(...(bus.channels[0] ?? new Float32Array(0)))).toBeGreaterThan(Math.max(...(mixed.channels[0] ?? new Float32Array(0))));
    // A stem of the voice and a bed of the rest sum to the whole bus (up to float rounding).
    const stem = busWindow({ ...input, clips: [voice], sounds: [] });
    const bed = busWindow({ ...input, clips: [music] });
    const left = bus.channels[0] ?? new Float32Array(0);
    expect((stem.channels[0] ?? new Float32Array(0)).length).toBe(left.length);
    let worst = 0;
    for (let i = 0; i < left.length; i++) worst = Math.max(worst, Math.abs((stem.channels[0]?.[i] ?? 0) + (bed.channels[0]?.[i] ?? 0) - (left[i] ?? 0)));
    expect(worst).toBeLessThan(1e-6);
  });

  test("sounds can be collected for a stretch of frames", () => {
    const Typer = scene({ name: "typer", duration: 60, render: () => <Typing at={0} cps={10} keys>abcdef</Typing> });
    const plan = planFilm(film(<Track><Clip scene={Typer} /></Track>));
    const all = collectSounds(plan);
    expect(collectSounds(plan, { from: 0, to: 60 })).toEqual(all);
    expect(collectSounds(plan, { from: 20, to: 40 })).toEqual(all.filter((s) => s.at >= 20 && s.at < 40));
  });
});
