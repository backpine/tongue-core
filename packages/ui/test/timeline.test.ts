import type { TransitionDoc } from "@tongue-core/project/doc";
import { describe, expect, test } from "bun:test";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { FilmDoc } from "@tongue-core/project/doc";
import type { LoadedFilm, PlayerEvent, PlayerEvents } from "../src/player/player.ts";
import { connectPlayer, type PlayerPort } from "../src/timeline/connect.ts";
import { clipAt, clipsIn, nextEdge, previousEdge, timelineModel } from "../src/timeline/model.ts";
import { lastStartedBy, narration, wordAt, wordsIn } from "../src/timeline/narration.ts";
import { filmstrip, PreviewCache, type PreviewSource } from "../src/timeline/previews.ts";
import { clipInRun, octaveOf, rowItems, rowTransitions, sameRowItems } from "../src/timeline/items.ts";
import { emptySelection, reduceSelection } from "../src/timeline/selection.ts";
import { ruler, rulerLabel, stepFor, timecode } from "../src/timeline/ticks.ts";
import { makeTimeline } from "../src/timeline/timeline.ts";
import { frameToX, frameWindow, initialView, reduceView, xToFrame, type View } from "../src/timeline/view.ts";
import { audioClip, fade, film, imageClip, sceneClip } from "./fixtures.ts";

// The timeline core on its own: the model of a film.json, the view and its geometry, the ruler,
// selection and previews; then the atom graph in a bare registry, where what matters is what
// does NOT happen: playhead reports and scrolling don't rebuild what doesn't depend on them.

const two = film([
  { id: "base", kind: "visual", clips: [sceneClip("intro", "title", 0, 90, { title: "Hello" }), imageClip("still", "dusk", 90, 120)], transitions: [fade("intro", "still", 90, 15)] },
  { id: "titles", kind: "visual", clips: [sceneClip("lower", "card", 100, 60, { label: "Tonight" })], transitions: [] },
  { id: "music", kind: "audio", clips: [audioClip("bed", "tone", 0, 210)], transitions: [] },
], 225);

/** An hour: 1,000 clips on one row, 108 frames each. */
const hour = (): FilmDoc => film([{ id: "base", kind: "visual", clips: Array.from({ length: 1000 }, (_, i) => sceneClip(`c${i}`, "title", i * 108, 108)), transitions: [] }], 108_000);

describe("the model", () => {
  const model = timelineModel(two);

  test("rows top to bottom: the top visual track first, then audio", () => {
    expect(model.rows.map((r) => r.id)).toEqual(["titles", "base", "music"]);
    expect(model.clips.get("intro")).toMatchObject({ row: "base", label: "title", detail: "Hello", start: 0, end: 90 });
    expect(model.clips.get("lower")?.detail).toBe("Tonight");
    expect(model.clips.get("still")).toMatchObject({ kind: "image", label: "dusk", detail: null });
  });

  test("a transition carries what film.json says about it", () => {
    const dissolve: TransitionDoc = { style: "dissolve", from: "a", to: "b", frames: 20, ease: "linear", start: 80, end: 100, noise: "ridged", size: 260, edge: "#ffb765", origin: null };
    const joined = timelineModel(film([{ id: "base", kind: "visual", clips: [sceneClip("a", "title", 0, 100), sceneClip("b", "title", 80, 60)], transitions: [dissolve] }], 140));
    const [t] = joined.rows[0]?.transitions ?? [];
    expect(t?.doc).toEqual(dissolve);
  });

  test("the clip at a frame, the clips in a stretch, the edges between them", () => {
    const base = model.rows[1];
    if (!base) throw new Error("two rows of pictures");
    expect(clipAt(base, 50)?.id).toBe("intro");
    expect(clipAt(base, 95)?.id).toBe("still");
    expect(clipAt(base, 220)).toBe(null);
    expect(clipsIn(base, 80, 100).map((c) => c.id)).toEqual(["intro", "still"]);
    expect(model.edges).toEqual([0, 90, 100, 105, 160, 210, 225]);
    expect([nextEdge(model, 0), nextEdge(model, 100), nextEdge(model, 224)]).toEqual([90, 105, 225]);
    expect([previousEdge(model, 0), previousEdge(model, 100), previousEdge(model, 101)]).toEqual([0, 90, 100]);
  });

  test("an hour of a thousand clips models in milliseconds", () => {
    const started = performance.now();
    const m = timelineModel(hour());
    expect(performance.now() - started).toBeLessThan(50);
    const row = m.rows[0];
    if (!row) throw new Error("one row");
    const t = performance.now();
    for (let f = 0; f < 108_000; f += 97) clipsIn(row, f, f + 500);
    expect(performance.now() - t).toBeLessThan(30);
  });
});

describe("the view", () => {
  const fitted = initialView(1000, 3000);

  test("it starts fitted: the whole film in the viewport", () => {
    expect(fitted.pxPerFrame).toBeCloseTo(1000 / 3000);
    expect(reduceView(fitted, { type: "resize", width: 1500 }).pxPerFrame).toBeCloseTo(0.5);
  });

  test("zooming keeps the frame under the anchor where it is", () => {
    const anchor = 400;
    const before = xToFrame(fitted, anchor);
    const zoomed = reduceView(fitted, { type: "zoom", factor: 4, anchor });
    expect(zoomed.pxPerFrame).toBeCloseTo(4 / 3);
    expect(xToFrame(zoomed, anchor)).toBeCloseTo(before, 6);
    expect(zoomed.fitted).toBe(false);
    // Out past fitting stops at fitting; in past a frame of 48 px stops there.
    expect(reduceView(zoomed, { type: "zoom", factor: 0.001, anchor }).pxPerFrame).toBeCloseTo(1000 / 3000);
    expect(reduceView(zoomed, { type: "zoom", factor: 1e6, anchor }).pxPerFrame).toBe(48);
  });

  test("scrolling stays within the film; an intent that changes nothing returns the same view", () => {
    const zoomed = reduceView(fitted, { type: "zoomTo", pxPerFrame: 2, anchor: 0 });
    expect(reduceView(zoomed, { type: "scroll", scroll: -50 }).scroll).toBe(0);
    expect(reduceView(zoomed, { type: "scroll", scroll: 1e9 }).scroll).toBe(3000 * 2 - 1000);
    expect(reduceView(zoomed, { type: "scroll", scroll: zoomed.scroll })).toBe(zoomed);
    expect(reduceView(fitted, { type: "fit" })).toBe(fitted);
  });

  test("reveal pages to a frame out of view, and leaves one in view alone", () => {
    const zoomed: View = reduceView(fitted, { type: "zoomTo", pxPerFrame: 2, anchor: 0 });
    expect(reduceView(zoomed, { type: "reveal", frame: 200 })).toBe(zoomed);
    const paged = reduceView(zoomed, { type: "reveal", frame: 900 });
    expect(frameToX(paged, 900)).toBeCloseTo(100);
  });

  test("the drawn window moves in steps: a scrolled pixel leaves it alone", () => {
    const zoomed = reduceView(fitted, { type: "zoomTo", pxPerFrame: 2, anchor: 0 });
    const a = frameWindow(reduceView(zoomed, { type: "scroll", scroll: 1000 }));
    const b = frameWindow(reduceView(zoomed, { type: "scroll", scroll: 1001 }));
    expect(b).toEqual(a);
    expect(a.from).toBeLessThanOrEqual(500);
    expect(a.to).toBeGreaterThanOrEqual(1000);
    const far = frameWindow(reduceView(zoomed, { type: "scroll", scroll: 3000 }));
    expect(far).not.toEqual(a);
  });
});

describe("the ruler", () => {
  test("labels sit at a step that reads well at the zoom", () => {
    expect(stepFor(10, 30)).toBe(10); // 100 px apart at 10 px a frame
    expect(stepFor(1, 30)).toBe(150); // 5 s
    expect(stepFor(0.01, 30)).toBe(9000); // 5 min
    expect(rulerLabel(0, 30, 30)).toBe("0:00");
    expect(rulerLabel(5400, 30, 900)).toBe("3:00");
    expect(rulerLabel(108_000, 30, 108_000)).toBe("1:00:00");
    expect(rulerLabel(155, 30, 5)).toBe("0:05:05");
    expect(timecode(108_225, 30)).toBe("01:00:07:15");
  });

  test("ticks over a window: majors labelled, minors between", () => {
    const r = ruler({ from: 0, to: 300 }, 1, 30);
    expect([r.step, r.minor]).toEqual([150, 15]);
    expect(r.ticks.filter((t) => t.major).map((t) => t.label)).toEqual(["0:00", "0:05", "0:10"]);
    expect(r.ticks.length).toBeGreaterThan(4);
  });
});

describe("row items", () => {
  const hourRow = timelineModel(hour()).rows[0];

  test("zoomed out, slivers of clips join runs; a selected one stands alone; transitions too thin vanish", () => {
    if (!hourRow) throw new Error("one row");
    const all = { from: 0, to: 108_000 };
    const out = rowItems(hourRow, all, octaveOf(0.011), new Set());
    expect(out.length).toBe(1);
    expect(out[0]).toMatchObject({ kind: "run", start: 0, end: 108_000 });
    const picked = rowItems(hourRow, all, octaveOf(0.011), new Set(["c500"]));
    expect(picked.map((i) => i.kind)).toEqual(["run", "clip", "run"]);
    // Close enough in, every clip draws on its own.
    expect(rowItems(hourRow, { from: 0, to: 1080 }, octaveOf(0.5), new Set()).every((i) => i.kind === "clip")).toBe(true);
    const base = timelineModel(two).rows[1];
    if (!base) throw new Error("two rows of pictures");
    expect(rowTransitions(base, { from: 0, to: 225 }, 0.25)).toEqual([]);
    expect(rowTransitions(base, { from: 0, to: 225 }, 1).length).toBe(1);
  });

  test("a run finds the clip under a frame; equal items are equal", () => {
    if (!hourRow) throw new Error("one row");
    const [run] = rowItems(hourRow, { from: 0, to: 108_000 }, octaveOf(0.011), new Set());
    if (run?.kind !== "run") throw new Error("one run");
    expect(clipInRun(run.clips, 108 * 300 + 5)?.id).toBe("c300");
    expect(clipInRun(run.clips, -1)).toBe(null);
    const again = rowItems(hourRow, { from: 0, to: 108_000 }, octaveOf(0.0115), new Set());
    expect(sameRowItems([run], again)).toBe(true);
  });
});

describe("selection", () => {
  test("select, toggle, extend over timeline order; nothing new gives the same value", () => {
    const one = reduceSelection(emptySelection, { type: "select", id: "a" });
    expect([...one.ids]).toEqual(["a"]);
    expect(reduceSelection(one, { type: "select", id: "a" })).toBe(one);
    const both = reduceSelection(one, { type: "toggle", id: "c" });
    expect([...both.ids].sort()).toEqual(["a", "c"]);
    const span = reduceSelection(one, { type: "extend", id: "d", order: ["a", "b", "c", "d", "e"] });
    expect([...span.ids]).toEqual(["a", "b", "c", "d"]);
    expect([...reduceSelection(span, { type: "keep", existing: new Set(["b", "d"]) }).ids]).toEqual(["b", "d"]);
  });
});

describe("previews", () => {
  test("a filmstrip: the clip's first frame, then a power-of-two grid (half a step clear of it)", () => {
    const strip = filmstrip({ start: 100, end: 400 }, 1, 50);
    expect(strip[0]).toEqual({ frame: 100, x: 0 });
    expect(strip.slice(1).map((s) => s.frame)).toEqual([192, 256, 320, 384]);
    // A little closer in (still the same octave): the same frames.
    expect(filmstrip({ start: 100, end: 400 }, 1.2, 50).map((s) => s.frame)).toEqual(strip.map((s) => s.frame));
    expect(filmstrip({ start: 100, end: 400 }, 1, 50, { from: 250, to: 330 }).map((s) => s.frame)).toEqual([256, 320]);
  });

  /** A stand-in ImageBitmap: all the cache does with one is close it. */
  const bitmapOf = (frame: number, closed: Array<number>): ImageBitmap => ({ width: 4, height: 2, close: () => { closed.push(frame); } });

  test("a remounted thumbnail gets a fresh request while its old one aborts", async () => {
    const closed: number[] = [];
    let calls = 0;
    const cache = new PreviewCache({
      preview: async () => bitmapOf(++calls, closed),
    }, 96);
    cache.want(8)();
    cache.want(8);
    await Promise.resolve();
    expect(calls).toBe(2);
    expect(closed).toEqual([1]);
    expect(cache.get(8)).not.toBeNull();
    cache.reset(null);
    expect(closed).toEqual([1, 2]);
  });

  test("one request per frame however many want it; aborted when nobody does; old ones closed", async () => {
    const asked: Array<number> = [], aborted: Array<number> = [], closed: Array<number> = [];
    const source: PreviewSource = {
      preview: (frame, _width, signal) => new Promise((resolve, reject) => {
        asked.push(frame);
        signal?.addEventListener("abort", () => { aborted.push(frame); reject(new Error("aborted")); });
        setTimeout(() => { if (!signal?.aborted) resolve(bitmapOf(frame, closed)); }, 5);
      }),
    };
    const cache = new PreviewCache(source, 160, 2);
    const arrived: Array<number> = [];
    cache.onArrive((f) => arrived.push(f));
    const releaseA = cache.want(10), releaseB = cache.want(10);
    const releaseC = cache.want(20);
    releaseC();
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toEqual([10, 20]);
    expect(aborted).toEqual([20]);
    expect(arrived).toEqual([10]);
    expect(cache.get(10)).not.toBe(null);
    releaseA();
    releaseB();
    // Two kept: a third evicts (and closes) the least recently used.
    cache.want(30);
    cache.want(40);
    await new Promise((r) => setTimeout(r, 20));
    expect(cache.size).toBe(2);
    expect(closed).toEqual([10]);
    cache.reset(null);
    expect(closed.sort()).toEqual([10, 30, 40]);
  });
});

describe("the atom graph", () => {
  test("a document builds the model once; playhead reports don't rebuild it or wake the clips", () => {
    const registry = AtomRegistry.make();
    const t = makeTimeline();
    registry.set(t.doc, hour());
    registry.set(t.view, { type: "resize", width: 1200 });
    registry.set(t.view, { type: "zoomTo", pxPerFrame: 2, anchor: 0 });
    const model = registry.get(t.model);
    // Read first, as a UI does (subscribing alone doesn't compute an atom, so its first build has
    // nothing to compare with and announces itself).
    registry.get(t.visibleClips("base"));
    registry.get(t.ruler);
    registry.get(t.playhead);
    let clipWakes = 0, rulerWakes = 0, playheadWakes = 0;
    const offs = [
      registry.subscribe(t.visibleClips("base"), () => clipWakes++),
      registry.subscribe(t.ruler, () => rulerWakes++),
      registry.subscribe(t.playhead, () => playheadWakes++),
    ];
    for (let f = 1; f <= 600; f++) registry.set(t.playhead, f);
    expect(playheadWakes).toBe(600);
    expect(registry.get(t.model)).toBe(model);
    expect([clipWakes, rulerWakes]).toEqual([0, 0]);
    // Scrolling within a window step wakes nothing either; the clips are the same array.
    const visible = registry.get(t.visibleClips("base"));
    for (let px = 0; px < 100; px++) registry.set(t.view, { type: "scroll", scroll: px });
    expect([clipWakes, rulerWakes]).toEqual([0, 0]);
    expect(registry.get(t.visibleClips("base"))).toBe(visible);
    // Scrolling far does.
    registry.set(t.view, { type: "scroll", scroll: 100_000 });
    expect(clipWakes).toBe(1);
    expect(registry.get(t.visibleClips("base"))[0]?.start).toBeGreaterThan(40_000);
    for (const off of offs) off();
  });

  test("intents become numbered commands, resolved against the reports", () => {
    const registry = AtomRegistry.make();
    const t = makeTimeline();
    registry.set(t.doc, two);
    const seen: Array<string> = [];
    registry.subscribe(t.commands, (c) => { if (c) seen.push(`${c.seq}:${JSON.stringify(c.command)}`); });
    registry.set(t.commands, { type: "seek", frame: 400 });
    registry.set(t.commands, { type: "seek", frame: 400 });
    registry.set(t.playhead, 95);
    registry.set(t.commands, { type: "step", frames: -10 });
    registry.set(t.commands, { type: "nextEdge" });
    registry.set(t.commands, { type: "toggle" });
    registry.set(t.playState, "playing");
    registry.set(t.commands, { type: "toggle" });
    expect(seen).toEqual([
      '1:{"type":"seek","frame":224}',
      '2:{"type":"seek","frame":224}',
      '3:{"type":"seek","frame":85}',
      '4:{"type":"seek","frame":100}',
      '5:{"type":"play"}',
      '6:{"type":"pause"}',
    ]);
  });

  test("a seek before a film goes through as asked (the player starts the film there)", () => {
    const registry = AtomRegistry.make();
    const t = makeTimeline();
    const seen: Array<string> = [];
    registry.subscribe(t.commands, (c) => { if (c) seen.push(JSON.stringify(c.command)); });
    registry.set(t.commands, { type: "seek", frame: 120.4 });
    registry.set(t.commands, { type: "seek", frame: -5 });
    expect(seen).toEqual(['{"type":"seek","frame":120}', '{"type":"seek","frame":0}']);
  });

  test("view and selection outlive a rebuild: the zoom stays, clips that are gone leave the selection", () => {
    const registry = AtomRegistry.make();
    const t = makeTimeline();
    registry.set(t.doc, two);
    registry.set(t.view, { type: "resize", width: 1000 });
    registry.set(t.view, { type: "zoomTo", pxPerFrame: 8, anchor: 0 });
    registry.set(t.selection, { type: "set", ids: ["intro", "lower"] });
    const rebuilt = film([{ id: "base", kind: "visual", clips: [sceneClip("intro", "title", 0, 300)], transitions: [] }], 300);
    registry.set(t.doc, rebuilt);
    expect(registry.get(t.view)).toMatchObject({ pxPerFrame: 8, length: 300, fitted: false });
    expect([...registry.get(t.selection).ids]).toEqual(["intro"]);
    expect(registry.get(t.rows).map((r) => r.id)).toEqual(["base"]);
  });

  test("connectPlayer: reports in, commands out", () => {
    const listeners: { readonly [E in PlayerEvent]: Set<(payload: PlayerEvents[E]) => void> } = {
      frame: new Set(), state: new Set(), playbackRate: new Set(), shown: new Set(), load: new Set(), readiness: new Set(), error: new Set(), ended: new Set(),
    };
    const emit = <E extends PlayerEvent>(event: E, payload: PlayerEvents[E]) => { for (const l of listeners[event]) l(payload); };
    const calls: Array<string> = [];
    const loaded: LoadedFilm = {
      doc: two,
      build: { format: "tongue.build", version: 1, tongue: "0.1.0", project: "p", source: "0".repeat(64), film: "film.json", assets: { dir: "assets", files: [] } },
      info: { width: 100, height: 100, fps: 30, length: 225, seconds: 7.5, tracks: [], assets: [], warnings: [] },
    };
    let range: PlayerPort["range"] = null;
    const player: PlayerPort = {
      on: (event, listener) => {
        listeners[event].add(listener);
        return () => { listeners[event].delete(listener); };
      },
      seek: (f) => { calls.push(`seek ${f}`); },
      play: () => { calls.push("play"); },
      pause: () => { calls.push("pause"); },
      setPlaybackRate: (rate) => { calls.push(`rate ${rate}`); emit("playbackRate", { rate }); },
      playbackRate: 1,
      setRange: (a, b) => { calls.push(`range ${a}-${b}`); range = { from: a, to: b }; },
      clearRange: () => { calls.push("clear"); range = null; },
      film: loaded, frame: 12, state: "paused", get range() { return range; }, readiness: null, shown: null,
    };
    const registry = AtomRegistry.make();
    const t = makeTimeline();
    const part = connectPlayer(registry, t, player);
    expect(registry.get(t.model)?.length).toBe(225);
    expect(registry.get(t.playhead)).toBe(12);
    emit("frame", { frame: 40 });
    emit("state", { state: "playing" });
    emit("shown", { frame: 40, scale: 0.5, exact: true });
    emit("readiness", { ranges: [{ from: 0, to: 225 }], progress: { files: 3, ready: 3, failed: 0, bytes: 10, bytesReady: 10 }, failed: [] });
    expect([registry.get(t.playhead), registry.get(t.playState), registry.get(t.shown)?.exact, registry.get(t.readiness)?.ready]).toEqual([40, "playing", true, 3]);
    // A reported playhead never becomes a seek; commands do.
    expect(calls).toEqual([]);
    registry.set(t.commands, { type: "step", frames: 5 });
    registry.set(t.commands, { type: "pause" });
    registry.set(t.commands, { type: "range", from: 90, to: 30 });
    expect(calls).toEqual(["seek 45", "pause", "range 30-90"]);
    expect(registry.get(t.range)).toEqual({ from: 30, to: 90 });
    registry.set(t.commands, { type: "playbackRate", rate: 3.7 });
    expect(calls.at(-1)).toBe("rate 3.7");
    expect(registry.get(t.playbackRate)).toBe(3.7);
    expect(registry.get(t.playhead)).toBe(40);
    part();
    emit("frame", { frame: 99 });
    expect(registry.get(t.playhead)).toBe(40);
  });
});

describe("narration", () => {
  const spoken = (id: string, start: number, duration: number, speed = 1) => ({
    ...audioClip(id, "voice", start, duration),
    speed,
    voice: { words: [{ text: "Hello,", start: 6, end: 18 }, { text: "world.", start: 21, end: 36 }, { text: "late", start: 900, end: 930 }] },
  });
  const narrated = film([
    { id: "main", kind: "visual", clips: [sceneClip("intro", "title", 0, 300, { title: "Hello" })], transitions: [] },
    { id: "voice", kind: "audio", clips: [spoken("one", 100, 60), spoken("two", 200, 30, 2)], transitions: [] },
    { id: "music", kind: "audio", clips: [audioClip("bed", "tone", 0, 300)], transitions: [] },
  ], 300);

  test("every narration word on the film's clock, in order: the clip's start and speed applied, words past the clip left out", () => {
    const words = narration(narrated);
    expect(words.map((w) => [w.text, w.start, w.end, w.clip])).toEqual([
      ["Hello,", 106, 118, "one"],
      ["world.", 121, 136, "one"],
      ["Hello,", 203, 209, "two"],
      ["world.", 210.5, 218, "two"],
    ]);
    expect(narration(two)).toEqual([]);
  });

  test("the word at a frame, by binary search; none between words or before the first", () => {
    const words = narration(narrated);
    expect(wordAt(words, 50)).toBeNull();
    expect(wordAt(words, 106)?.text).toBe("Hello,");
    expect(wordAt(words, 117.9)?.text).toBe("Hello,");
    expect(wordAt(words, 119)).toBeNull();
    expect(wordAt(words, 121)?.text).toBe("world.");
    expect(lastStartedBy(words, 50)).toBe(-1);
    expect(lastStartedBy(words, 119)).toBe(0);
    expect(lastStartedBy(words, 1000)).toBe(3);
    expect(wordsIn(words, 115, 125).map((w) => w.text)).toEqual(["Hello,", "world."]);
  });
});
