import { describe, expect, test } from "bun:test";
import { FrameCache } from "../src/cache.ts";
import { wavSeconds } from "../src/media.ts";
import { readConfig } from "../src/page.ts";
import { bufferedAhead, clampFrame, clockFrame, shownFrame, staleFrames, startBuffer, wantedFrames } from "../src/schedule.ts";

describe("scheduling", () => {
  test("paused: only the playhead, at full size; playing: a stretch ahead at the playback scale", () => {
    expect(wantedFrames({ playhead: 40, playing: false, last: 100, fps: 30, scale: 1, ahead: 4 })).toEqual([{ frame: 40, scale: 1 }]);
    const ahead = wantedFrames({ playhead: 40, playing: true, last: 100, fps: 30, scale: 0.5, ahead: 1 });
    expect(ahead.map((w) => w.frame)).toEqual(Array.from({ length: 31 }, (_, i) => 40 + i));
    expect(ahead.every((w) => w.scale === 0.5)).toBe(true);
    expect(wantedFrames({ playhead: 95, playing: true, last: 100, fps: 30, scale: 1, ahead: 4 }).length).toBe(6);
  });

  test("frames far from the playhead are dropped", () => {
    expect(staleFrames([0, 50, 69, 70, 100, 280, 281], 100, 30)).toEqual([0, 50, 69, 281]);
  });

  test("playback starts once about a second is ready without gaps", () => {
    const have = new Set([10, 11, 12, 14]);
    expect(bufferedAhead((f) => have.has(f), 10, 100)).toBe(3);
    expect(bufferedAhead((f) => have.has(f), 13, 100)).toBe(0);
    expect(startBuffer(0, 900, 30)).toBe(36);
    expect(startBuffer(890, 900, 30)).toBe(11);
  });

  test("the nearest earlier frame stands in while the playhead's renders", () => {
    const have = new Set([5]);
    expect(shownFrame((f) => have.has(f), 5)).toBe(5);
    expect(shownFrame((f) => have.has(f), 9)).toBe(5);
    expect(shownFrame((f) => have.has(f), 20)).toBeNull();
  });

  test("the clock and clamping", () => {
    expect(clockFrame(100, 1, 30)).toBe(130);
    expect(clockFrame(100, 0.03, 30)).toBe(100);
    expect(clockFrame(0, 0.1, 30)).toBe(3);
    expect(clampFrame(-4, 0, 50)).toBe(0);
    expect(clampFrame(49.6, 0, 50)).toBe(50);
    expect(clampFrame(7.4, 10, 50)).toBe(10);
  });
});

describe("the frame cache", () => {
  const bitmap = () => {
    const b = { closed: false, close() { b.closed = true; } };
    return b;
  };

  test("keeps the sharper copy and closes the other", () => {
    const cache = new FrameCache<ReturnType<typeof bitmap>>();
    const half = bitmap(), full = bitmap(), late = bitmap();
    cache.put(3, half, 0.5);
    expect(cache.has(3, 0.5)).toBe(true);
    expect(cache.has(3, 1)).toBe(false);
    cache.put(3, full, 1);
    expect(half.closed).toBe(true);
    expect(cache.has(3, 1)).toBe(true);
    cache.put(3, late, 0.5);
    expect(late.closed).toBe(true);
    expect(cache.get(3)?.value).toBe(full);
  });

  test("drop and clear close what they remove", () => {
    const cache = new FrameCache<ReturnType<typeof bitmap>>();
    const a = bitmap(), b = bitmap();
    cache.put(1, a, 1);
    cache.put(2, b, 1);
    cache.drop(1);
    expect(a.closed).toBe(true);
    expect([...cache.keys()]).toEqual([2]);
    cache.clear();
    expect(b.closed).toBe(true);
    expect(cache.size).toBe(0);
  });
});

describe("media and page config", () => {
  test("a WAV header says how long the audio is", () => {
    const sampleRate = 48000, channels = 2, seconds = 1.5;
    const data = sampleRate * channels * 2 * seconds;
    const bytes = new Uint8Array(44 + data);
    const view = new DataView(bytes.buffer);
    const put = (at: number, s: string) => { for (let i = 0; i < 4; i++) bytes[at + i] = s.charCodeAt(i); };
    put(0, "RIFF"); view.setUint32(4, 36 + data, true); put(8, "WAVE");
    put(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * channels * 2, true); view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true);
    put(36, "data"); view.setUint32(40, data, true);
    expect(wavSeconds(bytes)).toBeCloseTo(1.5);
    expect(wavSeconds(new Uint8Array(10))).toBeNull();
  });

  test("the page reads its config from the global, then the query string", () => {
    expect(readConfig(undefined, "")).toEqual({ film: "./film.js", assets: "./assets/", worker: "./worker.js", title: null, video: null, events: null, workers: null, scale: 1 });
    const config = readConfig({ film: "/films/a.js", title: "Demo", workers: 3 }, "?film=/films/b.js&scale=0.5");
    expect([config.film, config.title, config.workers, config.scale]).toEqual(["/films/b.js", "Demo", 3, 0.5]);
    expect(readConfig({ scale: -1 }, "").scale).toBe(1);
  });
});
