import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { YUV_HEADER, yuvSize } from "@tongue-core/engine";
import { video } from "@tongue-core/film";
import { FfmpegVideoFrames } from "../src/render/video-frames.ts";

// The server's video decoder on the tiny fixture's pattern.mp4 (320 × 180, 60 frames, a picture that
// changes every frame): frames read through a FIFO with backpressure, read ahead, reversed playback
// decoded a window at a time, two decoders per video, idle ones closed.

const fixture = join(import.meta.dir, "fixtures/tiny/media/pattern.mp4");
const asset = video("media/pattern.mp4", { name: "test-pattern" });
const info = { width: 320, height: 180, fps: 30, frames: 60, duration: 2 };
const dirs: Array<string> = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const frames = () => {
  const dir = mkdtempSync(join(tmpdir(), "tongue-video-frames-"));
  dirs.push(dir);
  return new FfmpegVideoFrames("ffmpeg", dir, () => ({ path: fixture, info }));
};

/** Asks for each frame in turn, as film frames would, and returns them (by index). */
async function play(video: FfmpegVideoFrames, order: ReadonlyArray<number>): Promise<ReadonlyMap<number, Uint8Array>> {
  const out = new Map<number, Uint8Array>();
  for (const index of order) {
    await video.prefetch([{ asset, frame: index }]);
    const frame = video.frame(asset, index);
    if (!frame) throw new Error(`frame ${index} wasn't decoded: ${video.explain(asset, index)}`);
    out.set(index, frame);
    await video.tick();
  }
  return out;
}

/** Runs `body` with a new decoder, and closes it however the body ends (an open one fails a later test). */
async function withFrames(body: (video: FfmpegVideoFrames) => Promise<void>): Promise<void> {
  const video = frames();
  try {
    await body(video);
  } finally {
    await video.close();
  }
}

/** Draws one film frame of a scene showing `shown` the way frameWithVideo does for <video>s inside
 *  scenes: reads every frame (the first display-list pass), decodes only what was missing, reads
 *  again (the second pass), then ends the film frame. Returns what the second pass found missing. */
async function drawScene(video: FfmpegVideoFrames, shown: ReadonlyArray<number>): Promise<ReadonlyArray<number>> {
  const missing = shown.filter((index) => video.frame(asset, index) === null);
  await video.prefetch(missing.map((frame) => ({ asset, frame })));
  const still = shown.filter((index) => video.frame(asset, index) === null);
  await video.tick();
  return still;
}

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
const hash = (bytes: Uint8Array | undefined) => (bytes ? Bun.hash(bytes) : 0);

describe("FfmpegVideoFrames", () => {
  test("frames are I420 images of the imported size, each one different", async () => {
    const decoder = frames();
    const forward = await play(decoder, range(0, 30));
    const first = forward.get(0) ?? new Uint8Array(0);
    expect(String.fromCharCode(...first.subarray(0, 4))).toBe("i420");
    expect(first.length).toBe(YUV_HEADER + yuvSize(320, 180));
    expect(new Set([...forward.values()].map(hash)).size).toBe(30);
    expect(decoder.counts).toEqual({ starts: 1, skipped: 0 });
    await decoder.close();
  });

  test("a clip playing backwards is decoded a window at a time, frame for frame what forward gives", async () => {
    const reference = frames();
    const forward = await play(reference, range(0, 60));
    await reference.close();
    const decoder = frames();
    const backward = await play(decoder, range(0, 60).reverse());
    for (const index of range(0, 60)) expect(hash(backward.get(index))).toBe(hash(forward.get(index)));
    // 59 alone, then windows of 30 ending at 58 and at 28: three starts, not sixty.
    expect(decoder.counts.starts).toBe(3);
    await decoder.close();
  });

  test("two clips of one video play side by side without restarting each other", async () => {
    const decoder = frames();
    const order = range(0, 15).flatMap((i) => [i, 40 + i]);
    const both = await play(decoder, order);
    expect(both.size).toBe(30);
    expect(decoder.counts.starts).toBe(2);
    await decoder.close();
  });

  test("a frame one clip holds stays while another clip of the same video plays on", () => withFrames(async (decoder) => {
    // One clip has reached the file's last frame and holds it; the other plays from the start.
    for (const playing of range(0, 30)) expect({ playing, missing: await drawScene(decoder, [59, playing]) }).toEqual({ playing, missing: [] });
    // The held frame was decoded once: one decoder for it, one for the clip playing on.
    expect(decoder.counts.starts).toBe(2);
  }));

  test("one film frame can show more frames of one video than are kept between film frames", () => withFrames(async (decoder) => {
    const shown = [0, 9, 18, 27, 36, 45];
    expect(await drawScene(decoder, shown)).toEqual([]);
    // Once that film frame is done the extra frames go: the video holds a few frames, not six.
    expect(shown.filter((index) => decoder.frame(asset, index) !== null).length).toBeLessThanOrEqual(4);
  }));

  test("a decoder nothing asks for is closed, and a later frame starts a new one", async () => {
    const decoder = frames();
    await play(decoder, range(0, 5));
    expect(decoder.active()).toBe(1);
    for (let i = 0; i < 40; i++) await decoder.tick();
    expect(decoder.active()).toBe(0);
    await play(decoder, [5]);
    expect(decoder.counts.starts).toBe(2);
    await decoder.close();
  });

  test("an open decoder that isn't read from holds no more than its queue", async () => {
    const decoder = frames();
    await play(decoder, [0]);
    const before = process.memoryUsage().rss;
    await Bun.sleep(1500);
    // ffmpeg waits on the FIFO; this process holds a few frames at most (each about 86 KB here).
    expect(process.memoryUsage().rss - before).toBeLessThan(16 * 1024 * 1024);
    await decoder.close();
    expect(decoder.active()).toBe(0);
  });
});
