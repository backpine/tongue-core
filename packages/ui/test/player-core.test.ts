import { describe, expect, test } from "bun:test";
import type { ClipDoc } from "@tongue-core/project/doc";
import { AssetLoader, type AssetFileInfo } from "../src/player/assets.ts";
import { FrameCache } from "../src/player/frames.ts";
import { FilmNeeds } from "../src/player/needs.ts";
import { bufferedAhead, wantedFrames, type Situation } from "../src/player/schedule.ts";
import { film, sceneClip } from "./fixtures.ts";

// The player's pure parts: what frames need, the frame cache's budget, what to render next, and
// the order files are fetched in.

const doc = film;

describe("FilmNeeds", () => {
  const film = doc([
    {
      id: "main", kind: "visual",
      clips: [sceneClip("a", "title", 0, 60), sceneClip("b", "card", 60, 40, { photo: "beach" }), { kind: "video", id: "v", asset: "surf", in: 0, out: 2, speed: 1, reverse: false, freeze: false, fit: "cover", start: 200, duration: 60, end: 260, opacity: 1, origin: null }],
      transitions: [{ style: "fade", from: "a", to: "b", frames: 10, ease: "swift", start: 60, end: 70, origin: null }],
    },
    { id: "music", kind: "audio", clips: [{ kind: "audio", id: "m", asset: "bed", in: 0, out: 9, speed: 1, gain: 0, fadeIn: 0, fadeOut: 0, start: 0, duration: 270, end: 270, origin: null }], transitions: [] },
  ], 270);
  const needs = FilmNeeds.of(film);

  test("a frame needs the files of every clip on screen, the outgoing clip of a transition included", () => {
    expect(needs.pathsAt(10)).toEqual(["fonts/inter.ttf"]);
    expect(needs.spansAt(65).map((s) => s.clip)).toEqual(["a", "b"]);
    expect(needs.pathsAt(65)).toEqual(["fonts/inter.ttf", "images/beach.qoi"]);
    expect(needs.pathsAt(150)).toEqual([]);
    expect(needs.pathsAt(210)).toEqual(["video/surf/info.json", "video/surf/poster.qoi"]);
    expect(needs.pathsIn(90, 220)).toEqual(["fonts/inter.ttf", "images/beach.qoi", "video/surf/info.json", "video/surf/poster.qoi"]);
  });

  test("the soundtrack's files are apart from the frames'", () => {
    expect(needs.audio).toEqual(["audio/bed.wav"]);
    expect(needs.all).toContain("audio/bed.wav");
    expect(needs.pathsIn(0, 270)).not.toContain("audio/bed.wav");
  });

  test("ready stretches: everything but where a clip's files aren't there yet", () => {
    expect(needs.readyRanges(() => true)).toEqual([{ from: 0, to: 270 }]);
    expect(needs.readyRanges((p) => p !== "images/beach.qoi")).toEqual([{ from: 0, to: 60 }, { from: 100, to: 270 }]);
    expect(needs.readyRanges((p) => p.startsWith("fonts"))).toEqual([{ from: 0, to: 60 }, { from: 100, to: 200 }, { from: 260, to: 270 }]);
  });

  test("files in the order they are first needed", () => {
    expect([...needs.firstNeeded()].sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : 1))).toEqual([["audio/bed.wav", 0], ["fonts/inter.ttf", 0], ["images/beach.qoi", 60], ["video/surf/info.json", 200], ["video/surf/poster.qoi", 200]]);
  });

  test("an hour with a thousand clips answers fast", () => {
    const clips = Array.from({ length: 1000 }, (_, i) => sceneClip(`c${i}`, i % 2 ? "title" : "card", i * 108, 108, i % 2 ? {} : { photo: `p${i % 7}` }));
    const big = FilmNeeds.of(doc([{ id: "main", kind: "visual", clips, transitions: [] }], 108_000));
    const started = performance.now();
    for (let f = 0; f < 108_000; f += 7) big.pathsAt(f);
    expect(performance.now() - started).toBeLessThan(200);
    expect(big.pathsAt(107_999)).toEqual(["fonts/inter.ttf"]);
  });

  test("a video with a proxy needs the segment its frame is in (and the one before, at an edge)", () => {
    const video = (id: string, start: number, duration: number, at: number): ClipDoc => ({ kind: "video", id, asset: "surf", in: at, out: at + duration / 30, speed: 1, reverse: false, freeze: false, fit: "cover", start, duration, end: start + duration, opacity: 1, origin: null });
    const proxy = ["video/surf/info.json", "video/surf/poster.qoi", "video/surf/proxy/00000.mp4", "video/surf/proxy/00001.mp4", "video/surf/proxy/00002.mp4"];
    const seg = (k: number) => `video/surf/proxy/0000${k}.mp4`;
    const film = doc([{ id: "main", kind: "visual", clips: [video("v", 0, 240, 1), video("w", 240, 60, 0)], transitions: [{ style: "fade", from: "v", to: "w", frames: 15, ease: "swift", start: 240, end: 255, origin: null }] }], 300);
    const needs = FilmNeeds.of(film, proxy);
    const base = ["video/surf/info.json", "video/surf/poster.qoi"];
    // 1 s in: segment 0. At 4 s (frame 90) and for a tenth of a second after, segments 0 and 1.
    expect(needs.pathsAt(0)).toEqual([...base, seg(0)]);
    expect(needs.pathsAt(89)).toEqual([...base, seg(0)]);
    expect(needs.pathsAt(90)).toEqual([...base, seg(0), seg(1)]);
    expect(needs.pathsAt(94)).toEqual([...base, seg(1)]);
    expect(needs.pathsAt(230)).toEqual([...base, seg(2)]);
    // Through the fade, v is held at its out point (segment 2) while w starts at 0 s (segment 0).
    expect(needs.pathsAt(245)).toEqual([...base, seg(2), seg(0)]);
    // Segment 1 is 4–8 s, and a tenth of a second past 8 (frames 210–213).
    expect(needs.readyRanges((p) => p !== seg(1))).toEqual([{ from: 0, to: 90 }, { from: 214, to: 300 }]);
    // Without a proxy, a video clip needs its facts and poster only.
    expect(FilmNeeds.of(film).pathsAt(100)).toEqual(base);
  });

  test("a film module: every frame needs everything", () => {
    const all = FilmNeeds.everything(["fonts/a.ttf", "images/b.qoi"], 90);
    expect(all.pathsAt(45)).toEqual(["fonts/a.ttf", "images/b.qoi"]);
    expect(all.readyRanges((p) => p === "fonts/a.ttf")).toEqual([]);
  });
});

describe("FrameCache", () => {
  class Bitmap {
    closed = false;
    close() { this.closed = true; }
  }

  test("keeps the sharper copy of a frame, closing the other", () => {
    const cache = new FrameCache<Bitmap>(1000);
    const draft = new Bitmap(), sharp = new Bitmap(), late = new Bitmap();
    cache.put(5, draft, 0.25, 10);
    cache.put(5, sharp, 1, 100);
    cache.put(5, late, 0.5, 40);
    expect([draft.closed, sharp.closed, late.closed]).toEqual([true, false, true]);
    expect(cache.scaleOf(5)).toBe(1);
    expect(cache.bytes).toBe(100);
  });

  test("keeps to its budget, dropping what is furthest from the playhead, never the playhead's frame", () => {
    const cache = new FrameCache<Bitmap>(300);
    cache.setFocus(50);
    const made = new Map<number, Bitmap>();
    for (const f of [10, 49, 50, 51, 90]) {
      const b = new Bitmap();
      made.set(f, b);
      cache.put(f, b, 1, 100);
    }
    expect(cache.size).toBe(3);
    expect([...made].filter(([, b]) => b.closed).map(([f]) => f)).toEqual([10, 90]);
    expect(cache.has(50)).toBe(true);
    expect(cache.nearest(53, 4)).toBe(51);
    expect(cache.nearest(49, 2)).toBe(49);
    expect(cache.nearest(70, 5)).toBe(null);
    cache.clear();
    expect([...made.values()].every((b) => b.closed)).toBe(true);
  });
});

describe("wantedFrames", () => {
  const scales = { still: 1, play: 0.5, draft: 0.25 };
  const situation = (over: Partial<Situation> = {}): Situation => ({
    playhead: 100, playing: false, moving: false, first: 0, last: 899, fps: 30, scales, window: 31,
    cachedScale: () => null, rendering: () => false, ready: () => true, ...over,
  });

  test("paused on a frame nobody has drawn: a draft first, then the sharp frame, then neighbours", () => {
    expect(wantedFrames(situation())).toEqual([{ frame: 100, scale: 0.25 }, { frame: 100, scale: 1 }, { frame: 101, scale: 1 }, { frame: 99, scale: 1 }, { frame: 102, scale: 1 }]);
  });

  test("while the playhead is dragged, only drafts (the sharp frame waits until it settles)", () => {
    expect(wantedFrames(situation({ moving: true }))).toEqual([{ frame: 100, scale: 0.25 }]);
    expect(wantedFrames(situation({ moving: true, cachedScale: (f) => (f === 100 ? 0.25 : null) }))).toEqual([]);
  });

  test("no draft once something of the frame is there, nothing at all once it's sharp", () => {
    expect(wantedFrames(situation({ cachedScale: (f) => (f === 100 ? 0.25 : null) }))[0]).toEqual({ frame: 100, scale: 1 });
    expect(wantedFrames(situation({ cachedScale: () => 1 }))).toEqual([]);
  });

  test("playing: the next second at the playback scale, inside the range", () => {
    const wants = wantedFrames(situation({ playing: true, last: 110 }));
    expect(wants.map((w) => w.frame)).toEqual([100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110]);
    expect(wants.every((w) => w.scale === 0.5)).toBe(true);
  });

  test("frames being rendered, or whose files aren't loaded, are left out", () => {
    const wants = wantedFrames(situation({ playing: true, rendering: (f) => f === 101, ready: (f) => f < 105 }));
    expect(wants.map((w) => w.frame)).toEqual([100, 102, 103, 104]);
  });

  test("buffered: frames from the playhead on, without a gap", () => {
    expect(bufferedAhead((f) => (f === 103 ? null : 0.5), 100, 200, 0.5)).toBe(3);
    expect(bufferedAhead(() => 0.25, 100, 200, 0.5)).toBe(0);
  });
});

describe("AssetLoader", () => {
  const files: ReadonlyArray<AssetFileInfo> = [
    { path: "fonts/a.ttf", bytes: 3, hash: null },
    { path: "images/b.qoi", bytes: 5, hash: null },
    { path: "images/c.qoi", bytes: 7, hash: null },
  ];
  const settled = () => new Promise((r) => setTimeout(r, 5));

  test("fetches the most urgent first (ties in build order), one at a time when asked to", async () => {
    const order: Array<string> = [];
    const loader = new AssetLoader(files, async (path) => { order.push(path); return new Uint8Array(files.find((file) => file.path === path)?.bytes ?? 0); }, 1);
    // b starts at once; then a, asked for sooner, goes before c.
    loader.want(["images/c.qoi", "images/b.qoi"], 100);
    loader.want(["fonts/a.ttf"], 1);
    await settled();
    expect(order).toEqual(["images/b.qoi", "fonts/a.ttf", "images/c.qoi"]);
    expect(loader.progress()).toEqual({ files: 3, ready: 3, failed: 0, bytes: 15, bytesReady: 15 });
  });

  test("a file whose contents don't match its hash fails, and says why; retry tries again", async () => {
    const good = "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81"; // sha-256 of [1, 2, 3]
    let attempt = 0;
    const loader = new AssetLoader([{ path: "x.bin", bytes: 3, hash: good }], async () => (attempt++ === 0 ? new Uint8Array([9, 9, 9]) : new Uint8Array([1, 2, 3])));
    const seen: Array<string> = [];
    loader.onChange((p) => seen.push(`${p}:${loader.status(p)}`));
    loader.want(["x.bin"], 0);
    await settled();
    expect(loader.status("x.bin")).toBe("failed");
    expect(loader.error("x.bin")).toBe("its contents don't match the build (the hash differs)");
    loader.retry();
    await settled();
    expect(loader.isReady("x.bin")).toBe(true);
    expect(seen).toEqual(["x.bin:loading", "x.bin:failed", "x.bin:loading", "x.bin:ready"]);
  });

  test("nothing is fetched until asked for", async () => {
    let fetched = 0;
    const loader = new AssetLoader(files, async () => { fetched++; return new Uint8Array(); });
    await settled();
    expect(fetched).toBe(0);
    expect(loader.status("fonts/a.ttf")).toBe("waiting");
    loader.dispose();
  });
});
