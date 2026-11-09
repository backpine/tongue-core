import { describe, expect, test } from "bun:test";
import { AssetLoader } from "../src/player/assets.ts";
import { FilmNeeds } from "../src/player/needs.ts";
import { film } from "./fixtures.ts";
import { MediaFailure } from "@tongue-core/project/media";
import { Soundtrack } from "../src/player/audio.ts";
import type { MixResult } from "../src/player/pool.ts";
import { ProxyVideos } from "../src/player/video.ts";
import { CANCELLED_PREVIEW } from "../src/player/protocol.ts";

const proxy = () => ({ codec: "avc1.64001f", width: 16, height: 16, segments: [{ first: 0, frames: 30 }, { first: 30, frames: 30 }] });

async function until(test: () => boolean): Promise<void> {
  const deadline = performance.now() + 2000;
  while (!test()) { if (performance.now() >= deadline) throw new Error("timed out"); await Bun.sleep(1); }
}

describe("bounded remote playback", () => {
  test("evicting the last cached segment preserves a request for a different segment", async () => {
    const needs: Array<string> = [];
    const videos = new ProxyVideos((path) => needs.push(path));
    videos.file("video/screen/info.json", new Uint8Array(), proxy);
    videos.file("video/screen/proxy/00000.mp4", new Uint8Array(1), proxy);
    let settled = false;
    const pending = videos.frame("screen", 30).then(() => "decoded", (error: unknown) => error instanceof Error ? error.message : String(error)).finally(() => { settled = true; });
    await until(() => needs.length > 0);
    videos.forget("video/screen/proxy/00000.mp4");
    await Promise.resolve(); await Promise.resolve();
    expect(settled).toBe(false);
    videos.fail("video/screen/proxy/00001.mp4", "expected transport failure");
    expect(await pending).toBe("expected transport failure");
    videos.reset();
  });
  test("reset cancels pending video requests without reporting missing media", async () => {
    const needs: Array<string> = [];
    const videos = new ProxyVideos((path) => needs.push(path));
    videos.file("video/screen/info.json", new Uint8Array(), proxy);
    const pending = videos.frame("screen", 30).catch((error: unknown) => error instanceof Error ? error.message : String(error));
    await until(() => needs.length > 0);
    videos.reset();
    expect(await pending).toBe(CANCELLED_PREVIEW);
  });
  test("video waits are registered before a synchronous transport reply", async () => {
    const videos = new ProxyVideos((path) => videos.fail(path, "immediate transport failure"));
    videos.file("video/screen/info.json", new Uint8Array(), proxy);
    await expect(videos.frame("screen", 30)).rejects.toThrow("immediate transport failure");
    videos.reset();
  });
  test("a truncated preview is an integrity failure", async () => {
    const loader = new AssetLoader([{ path: "proxy", bytes: 10, hash: null }], async () => new Uint8Array(4));
    loader.want(["proxy"], 0); await until(() => loader.status("proxy") === "failed");
    expect(loader.failure("proxy")).toMatchObject({ reason: "integrity", retryable: false });
    loader.dispose();
  });
  test("seeks cancel pending audio without old jobs removing the new generation", async () => {
    const signals: Array<AbortSignal> = [];
    const soundtrack = new Soundtrack({ fps: 30, length: 3000, mix: (_from, _to, signal) => {
      signals.push(signal);
      return new Promise<MixResult>((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true }));
    } });
    soundtrack.prepare(0); soundtrack.reset(); soundtrack.prepare(0);
    await Promise.resolve(); await Promise.resolve();
    soundtrack.prepare(0);
    expect(signals.length).toBe(6);
    expect(signals.slice(0, 3).every((signal) => signal.aborted)).toBe(true);
    expect(signals.slice(3).every((signal) => !signal.aborted)).toBe(true);
    soundtrack.dispose();
  });
  test("exposes structured media failures and retries after access is restored", async () => {
    let denied = true;
    const loader = new AssetLoader([{ path: "voice", bytes: 4, hash: null }], async () => {
      if (denied) throw new MediaFailure({ asset: "voice", source: "https://media.example/voice", reason: "http", status: 403, retryable: false, message: "access denied" });
      return new Uint8Array(4);
    });
    loader.want(["voice"], 0); await until(() => loader.status("voice") === "failed");
    expect(loader.failure("voice")).toMatchObject({ reason: "http", status: 403, retryable: false });
    denied = false; loader.retry(); await until(() => loader.isReady("voice"));
    expect(loader.progress().failed).toBe(0); loader.dispose();
  });
  test("evicts old bytes and tells workers to discard the same segments", async () => {
    const entries = Array.from({ length: 6 }, (_, k) => ({ path: `video/screen/proxy/0000${k}.mp4`, bytes: 4, hash: null }));
    const evicted: Array<string> = [];
    const loader = new AssetLoader(entries, async () => new Uint8Array(4), 2, 8);
    loader.onEvict = (path) => evicted.push(path);
    for (const file of entries) { loader.retain([file.path]); loader.want([file.path], 0); await until(() => loader.isReady(file.path)); }
    expect(loader.heldBytes).toBeLessThanOrEqual(8);
    expect(evicted.length).toBe(4);
    expect(loader.isReady(entries[0]?.path ?? "")).toBe(false);
    loader.dispose();
  });

  test("a seek cancels obsolete transfers and fetches the new window", async () => {
    let cancelled = false;
    const loader = new AssetLoader([{ path: "old", bytes: 4, hash: null }, { path: "new", bytes: 4, hash: null }], (path, signal) => path === "new" ? Promise.resolve(new Uint8Array(4)) : new Promise((_resolve, reject) => signal.addEventListener("abort", () => { cancelled = true; reject(new Error("aborted")); }, { once: true })), 1, 4);
    loader.retain(["old"]); loader.want(["old"], 0);
    await until(() => loader.status("old") === "loading");
    loader.retain(["new"]); loader.want(["new"], 0);
    await until(() => loader.isReady("new"));
    expect(cancelled).toBe(true); expect(loader.status("old")).toBe("waiting"); expect(loader.progress().failed).toBe(0);
    loader.dispose();
  });

  test("audio depends on nearby source segments, with trims and speed applied", () => {
    const doc = film([{ id: "audio", kind: "audio", transitions: [], clips: [{ kind: "audio", id: "voice", asset: "voice", in: 40, out: 100, speed: 2, gain: 0, fadeIn: 0, fadeOut: 0, start: 0, duration: 900, end: 900, origin: null }] }], 900);
    const files = ["audio/voice.wav", "audio/voice/info.json", ...Array.from({ length: 30 }, (_, k) => `audio/voice/${String(k).padStart(5, "0")}.wav`)];
    const needs = FilmNeeds.of(doc, files);
    const paths = needs.audioPathsIn(300, 330);
    expect(paths).toContain("audio/voice/info.json");
    expect(paths).toContain("audio/voice/00015.wav");
    expect(paths).not.toContain("audio/voice.wav");
    expect(paths).not.toContain("audio/voice/00000.wav");
    expect(paths.length).toBeLessThan(5);
  });
});
