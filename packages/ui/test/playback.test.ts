import { describe, expect, test } from "bun:test";
import { sizeAtScale } from "@tongue-core/engine";
import { AssetLoader } from "../src/player/assets.ts";
import { dueChunks, Soundtrack } from "../src/player/audio.ts";
import { FrameCache } from "../src/player/frames.ts";
import { CANCELLED_PREVIEW, parseToVideo, parseToWorker, parseVideoRequest } from "../src/player/protocol.ts";
import { bufferedAhead, playbackBuffer, startBuffer, wantedFrames, type Situation } from "../src/player/schedule.ts";
import { ProxyVideos } from "../src/player/video.ts";

// Playback that never wedges. Each case is one way it did: a frame cache that kept what had been
// played and evicted what was needed to start again; a preview request dropped from the queue
// without a word to the worker waiting on it; decodes for where the playhead was, run after it had
// jumped; a soundtrack that put the whole film on the clock.

class Bitmap {
  closed = false;
  close() { this.closed = true; }
}

const FILM = { width: 1920, height: 1080 };
const BUDGET = 256 * 1024 * 1024;
const frameBytes = (scale: number) => { const size = sizeAtScale(FILM, scale); return size.width * size.height * 4; };

describe("the frame cache while playing", () => {
  test("keeps what is ahead of the playhead: every frame behind it goes before any ahead", () => {
    const cache = new FrameCache<Bitmap>(400);
    cache.setFocus(100, "ahead");
    const made = new Map<number, Bitmap>();
    for (const frame of [97, 98, 99, 100, 101, 102, 103, 104]) {
      const bitmap = new Bitmap();
      made.set(frame, bitmap);
      cache.put(frame, bitmap, 1, 100);
    }
    // Four fit: the playhead's frame and the three nearest after it; behind, nothing is kept.
    expect([...made].filter(([, bitmap]) => !bitmap.closed).map(([frame]) => frame)).toEqual([100, 101, 102, 103]);
    expect(cache.has(104)).toBe(false);
  });

  test("paused, it keeps both sides: someone may step either way", () => {
    const cache = new FrameCache<Bitmap>(300);
    cache.setFocus(100, "around");
    for (const frame of [97, 99, 100, 101, 103]) cache.put(frame, new Bitmap(), 1, 100);
    expect([97, 99, 100, 101, 103].filter((frame) => cache.has(frame))).toEqual([99, 100, 101]);
  });

  test("says how many frames of a size its budget holds", () => {
    const cache = new FrameCache<Bitmap>(BUDGET);
    expect(cache.capacity(frameBytes(0.75))).toBe(57);
    expect(cache.capacity(frameBytes(1))).toBe(32);
    expect(cache.capacity(BUDGET * 2)).toBe(1);
  });
});

describe("the playback buffer", () => {
  test("never asks for more frames than the frame cache keeps ahead of the playhead", () => {
    for (const scale of [0.25, 0.5, 0.75, 1, 2]) {
      const capacity = new FrameCache<Bitmap>(BUDGET).capacity(frameBytes(scale));
      const buffer = playbackBuffer(30, 1, capacity);
      expect(buffer.window).toBeLessThanOrEqual(capacity);
      expect(buffer.start).toBeLessThanOrEqual(buffer.window);
      expect(buffer.start).toBeGreaterThanOrEqual(1);
    }
  });

  test("is a second ahead and a second to start when the cache holds plenty", () => {
    expect(playbackBuffer(30, 1, 1000)).toEqual({ window: 31, start: 30 });
    expect(playbackBuffer(24, 2, 1000)).toEqual({ window: 49, start: 24 });
  });

  test("starts with what is left near the end of the film", () => {
    expect(startBuffer(895, 899, 30)).toBe(5);
    expect(startBuffer(100, 899, 30)).toBe(30);
  });

  test("4× keeps the sampled frames and the exact unsampled range endpoint under the same cache budget", () => {
    const cache = new FrameCache<Bitmap>(400);
    cache.setFocus(5, "ahead", 4, 16);
    for (const f of [6, 7, 8, 10, 5, 9, 13, 16]) cache.put(f, new Bitmap(), 1, 100);
    expect(cache.size).toBe(4);
    expect(bufferedAhead((f) => cache.scaleOf(f), 5, 16, 1, 4)).toBe(4);
    const wants = wantedFrames({ playhead: 5, playing: true, moving: false, first: 5, last: 16, fps: 30,
      scales: { still: 1, play: 1, draft: 0.25 }, window: 4, step: 4,
      cachedScale: () => null, rendering: () => false, ready: () => true });
    expect(wants.map(({ frame }) => frame)).toEqual([5, 9, 13, 16]);
  });

  /** Playing from `from` for `played` frames, every frame drawn as soon as it is wanted, then a stall: can playback start again? */
  function resumesAfterAStall(scale: number, played: number): boolean {
    const bytes = frameBytes(scale);
    const cache = new FrameCache<Bitmap>(BUDGET);
    const buffer = playbackBuffer(30, 1, cache.capacity(bytes));
    const scales = { still: scale, play: scale, draft: scale / 4 };
    const situation = (playhead: number): Situation => ({
      playhead, playing: true, moving: false, first: 0, last: 19_000, fps: 30, scales, window: buffer.window,
      cachedScale: (frame) => cache.scaleOf(frame), rendering: () => false, ready: () => true,
    });
    const drawWanted = (playhead: number) => {
      // Drawing the wanted frames, the way the workers' answers arrive: each one put as it comes.
      for (let round = 0; round < 3; round++) for (const want of wantedFrames(situation(playhead))) cache.put(want.frame, new Bitmap(), want.scale, bytes);
    };
    let playhead = 1000;
    for (; playhead < 1000 + played; playhead++) {
      cache.setFocus(playhead, "ahead");
      drawWanted(playhead);
    }
    // The frame the clock reached wasn't there in time (a segment still on its way): it buffers.
    cache.setFocus(playhead, "ahead");
    drawWanted(playhead);
    return bufferedAhead((frame) => cache.scaleOf(frame), playhead, 19_000, scale) >= startBuffer(playhead, 19_000, buffer.start);
  }

  test("after playing and stalling, playback can always start again, whatever the frame size", () => {
    for (const scale of [0.25, 0.5, 0.625, 0.75, 0.875, 1, 1.5, 2]) expect([scale, resumesAfterAStall(scale, 300)]).toEqual([scale, true]);
  });
});

describe("preview requests the window leaves behind", () => {
  async function until(test: () => boolean): Promise<void> {
    const deadline = performance.now() + 2000;
    while (!test()) { if (performance.now() >= deadline) throw new Error("timed out"); await Bun.sleep(1); }
  }

  test("are cancelled whether their transfer started or not, so nobody waits on them", async () => {
    const files = ["a", "b", "c"].map((path) => ({ path, bytes: 1, hash: null }));
    const loader = new AssetLoader(files, () => new Promise<Uint8Array>(() => {}), 1);
    const cancelled: Array<string> = [];
    loader.onCancel = (path) => cancelled.push(path);
    loader.want(["a", "b"], 0);
    await until(() => loader.status("a") === "loading");
    expect(loader.status("b")).toBe("waiting");
    loader.retain(["c"]);
    expect(cancelled.sort()).toEqual(["a", "b"]);
    loader.dispose();
  });

  test("a video waiting on a segment that never started moves on at once", async () => {
    const proxy = { codec: "avc1.64001f", width: 16, height: 16, segments: [{ first: 0, frames: 30 }, { first: 30, frames: 30 }, { first: 60, frames: 30 }] };
    const files = ["video/screen/proxy/00000.mp4", "video/screen/proxy/00001.mp4", "video/screen/proxy/00002.mp4"].map((path) => ({ path, bytes: 1, hash: null }));
    // One transfer at a time, none finishing: what a slow host is like with the queue backed up.
    const loader = new AssetLoader(files, () => new Promise<Uint8Array>(() => {}), 1);
    const needed: Array<string> = [];
    // Wired as the player wires them: the video asks the loader; a cancelled request answers the video.
    const videos = new ProxyVideos((path) => { needed.push(path); loader.want([path], 0); });
    loader.onCancel = (path) => videos.fail(path, CANCELLED_PREVIEW);
    videos.file("video/screen/info.json", new Uint8Array(), () => proxy);
    loader.want(["video/screen/proxy/00000.mp4"], 0);
    await until(() => loader.status("video/screen/proxy/00000.mp4") === "loading");
    const waiting = videos.frame("screen", 45).then(() => "decoded", (error: unknown) => error instanceof Error ? error.message : String(error));
    await until(() => needed.includes("video/screen/proxy/00001.mp4"));
    expect(loader.status("video/screen/proxy/00001.mp4")).toBe("waiting");
    // The playhead jumped: the window holds neither segment any more.
    loader.retain([]);
    expect(await waiting).toBe(CANCELLED_PREVIEW);
    // The video's queue is free: the next frame asks for its own segment straight away.
    void videos.frame("screen", 75).catch(() => {});
    await until(() => needed.includes("video/screen/proxy/00002.mp4"));
    videos.reset();
    loader.dispose();
  });
});

describe("playback decodes a seek supersedes", () => {
  async function until(test: () => boolean): Promise<void> {
    const deadline = performance.now() + 2000;
    while (!test()) { if (performance.now() >= deadline) throw new Error("timed out"); await Bun.sleep(1); }
  }
  const proxy = { codec: "avc1.64001f", width: 16, height: 16, segments: [0, 1, 2, 3].map((k) => ({ first: k * 30, frames: 30 })) };

  test("are skipped, not decoded; current playback and previews are decoded", async () => {
    const needed: Array<string> = [];
    const videos = new ProxyVideos((path) => needed.push(path));
    videos.file("video/screen/info.json", new Uint8Array(), () => proxy);
    // What a request ends as: skipped (cancelled), or taken up for decoding (these bytes aren't a
    // real proxy, so decoding fails, but it got there).
    const outcome = (frame: number, epoch: number | null) => videos.frame("screen", frame, epoch).then(() => "decoded", (error: unknown) => (error instanceof Error && error.message === CANCELLED_PREVIEW ? "skipped" : "taken up"));
    const before = outcome(15, 0);
    const preview = outcome(45, null);
    await until(() => needed.length === 2);
    // A jump: epoch 1. Playback's new request comes after it.
    videos.supersede(1);
    const current = outcome(75, 1);
    await until(() => needed.length === 3);
    expect(needed).toEqual(["video/screen/proxy/00000.mp4", "video/screen/proxy/00001.mp4", "video/screen/proxy/00002.mp4"]);
    for (const k of [0, 1, 2]) videos.file(`video/screen/proxy/0000${k}.mp4`, new Uint8Array(1), () => proxy);
    expect(await Promise.all([before, preview, current])).toEqual(["skipped", "taken up", "taken up"]);
    // Superseded before it was even asked for: nothing is fetched for it.
    expect(await outcome(105, 0)).toBe("skipped");
    expect(needed.length).toBe(3);
    videos.reset();
  });

  test("a decode waiting on the network doesn't hold up one whose segment is here", async () => {
    const needed: Array<string> = [];
    const videos = new ProxyVideos((path) => needed.push(path));
    videos.file("video/screen/info.json", new Uint8Array(), () => proxy);
    videos.file("video/screen/proxy/00002.mp4", new Uint8Array(1), () => proxy);
    // A thumbnail far away waits for its segment from a slow host…
    let thumbnail = "waiting";
    void videos.frame("screen", 15, null).then(() => { thumbnail = "decoded"; }, (error: unknown) => { thumbnail = error instanceof Error ? error.message : String(error); });
    await until(() => needed.length === 1);
    // …while playback asks for a frame whose segment is here: it is taken up at once, not after.
    // (Its bytes aren't a real proxy, so it fails in decoding; what matters is that it got there.)
    const playback = await Promise.race([videos.frame("screen", 75, 0).then(() => "decoded", () => "taken up"), Bun.sleep(500).then(() => "held up")]);
    expect(playback).toBe("taken up");
    expect(thumbnail).toBe("waiting");
    videos.reset();
  });

  test("the epoch travels with frame and video requests, and arrives at the video worker on its own", () => {
    expect(parseToWorker({ kind: "frame", id: 1, frame: 10, scale: 0.5, output: "bitmap", epoch: 3 })).toEqual({ kind: "frame", id: 1, frame: 10, scale: 0.5, output: "bitmap", epoch: 3 });
    expect(parseToWorker({ kind: "frame", id: 1, frame: 10, scale: 0.5, output: "bitmap", epoch: null })).toMatchObject({ epoch: null });
    expect(parseToWorker({ kind: "frame", id: 1, frame: 10, scale: 0.5, output: "bitmap", epoch: -1 })).toBeNull();
    expect(parseToWorker({ kind: "frame", id: 1, frame: 10, scale: 0.5, output: "bitmap" })).toBeNull();
    expect(parseVideoRequest({ kind: "want", id: 2, epoch: 4, frames: [{ video: "screen", frame: 3 }] })).toEqual({ kind: "want", id: 2, epoch: 4, frames: [{ video: "screen", frame: 3 }] });
    expect(parseVideoRequest({ kind: "want", id: 2, epoch: "4", frames: [] })).toBeNull();
    expect(parseToVideo({ kind: "epoch", epoch: 5 })).toEqual({ kind: "epoch", epoch: 5 });
    expect(parseToVideo({ kind: "epoch", epoch: 1.5 })).toBeNull();
  });
});

describe("the soundtrack on the audio clock", () => {
  const options = (over: Partial<Parameters<typeof dueChunks>[0]> = {}): Parameters<typeof dueChunks>[0] => ({
    next: 0, size: 150, fps: 30, length: 19_266, startFrame: 0, startTime: 10, now: 10, horizon: 7.5, mixed: () => true, ...over,
  });

  test("puts sound on the clock a little ahead of it, never the whole film", () => {
    const due = dueChunks(options());
    expect(due.map((chunk) => chunk.chunk)).toEqual([0, 1]);
    expect(due[0]).toEqual({ chunk: 0, when: 10, offset: 0 });
    expect(due[1]).toEqual({ chunk: 1, when: 15, offset: 0 });
  });

  test("takes the next chunks as the clock gets near them", () => {
    expect(dueChunks(options({ next: 2, now: 15 })).map((chunk) => chunk.chunk)).toEqual([2]);
    expect(dueChunks(options({ next: 2, now: 12 }))).toEqual([]);
  });

  test("starts part way into the chunk playback started in", () => {
    expect(dueChunks(options({ startFrame: 75 }))[0]).toEqual({ chunk: 0, when: 10, offset: 2.5 });
  });

  test("4× compresses time between chunks while seeking at the unscaled sample offset", () => {
    const due = dueChunks(options({ startFrame: 75, rate: 4, horizon: 2 }));
    expect(due).toEqual([{ chunk: 0, when: 10, offset: 2.5 }, { chunk: 1, when: 10.625, offset: 0 }, { chunk: 2, when: 11.875, offset: 0 }]);
  });

  test("waits for a chunk still being mixed, and stops at the end of the film", () => {
    expect(dueChunks(options({ mixed: (chunk) => chunk !== 1 })).map((chunk) => chunk.chunk)).toEqual([0]);
    expect(dueChunks(options({ next: 128, startFrame: 19_200, length: 19_266 })).map((chunk) => chunk.chunk)).toEqual([128]);
  });
});

test("bounded playback requests the next audio chunk before a seek or clock crosses its boundary", () => {
  const starts: number[] = [];
  const sound = new Soundtrack({ fps: 30, length: 300, ahead: 1, mix: async from => {
    starts.push(from);
    throw new Error("No audio device in this scheduling test");
  } });
  sound.prepare(100);
  expect(starts).toEqual([0]);
  sound.prepare(125);
  expect(starts).toEqual([0, 150]);
  sound.dispose();
});
