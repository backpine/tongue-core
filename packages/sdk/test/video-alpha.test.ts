import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { decodeQoi, YUV_HEADER, yuvSize } from "@tongue-core/engine";
import { video } from "@tongue-core/film";
import { Effect } from "effect";
import { importVideo, makeProxy } from "../src/import/media.ts";
import { FfmpegVideoFrames } from "../src/render/video-frames.ts";

test("WebM alpha survives probing, poster import, proxy encoding, and original-footage rendering", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tongue-alpha-"));
  const file = join(dir, "bands.webm"), asset = video(file);
  const width = 64, height = 32, pixels = width * height;
  const bands = [0, 64, 128, 255];
  const samples = bands.map((_, i) => width * 16 + i * 16 + 8);
  const raw = new Uint8Array(pixels * 4 * 4);
  for (let i = 0; i < raw.length / 4; i++) {
    raw.set([255, 255, 255, bands[Math.floor((i % width) / 16)] ?? 0], i * 4);
  }
  const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>) => Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));
  try {
    const encoded = Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", "64x32", "-r", "4", "-i", "-", "-c:v", "libvpx-vp9", "-lossless", "1", "-pix_fmt", "yuva420p", file], { stdin: raw });
    expect(encoded.exitCode).toBe(0);
    const { info, poster } = await run(importVideo("bands", file, width));
    expect(info.alpha).toBe("vp9");
    expect(info.frames).toBe(4);
    const posterPixels = decodeQoi(poster).data;
    const check = (actual: number[], expected: number[], tolerance: number) => {
      expect(actual).toHaveLength(expected.length);
      for (const [i, n] of actual.entries()) expect(Math.abs(n - (expected[i] ?? -1000))).toBeLessThanOrEqual(tolerance);
    };
    check(samples.map(i => posterPixels[i * 4 + 3] ?? -1000), bands, 1);
    await run(makeProxy(file, info, dir));
    const packed = Bun.spawnSync(["ffmpeg", "-v", "error", "-i", join(dir, "00000.mp4"), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"]);
    expect(packed.exitCode).toBe(0);
    expect(packed.stdout.length).toBe(yuvSize(width, height * 2));
    // Limited-range H.264 luma for the four matte bands. In particular gray must stay gray.
    check(samples.map(i => packed.stdout[pixels + i] ?? -1000), [16, 71, 126, 235], 2);
    const frames = new FfmpegVideoFrames("ffmpeg", dir, () => ({ path: file, info }));
    try {
      for (const frame of [2, 0, 1]) {
        await frames.prefetch([{ asset, frame }]);
        const bytes = frames.frame(asset, frame);
        if (!bytes) throw Error(frames.explain(asset, frame));
        expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("i42a");
        const offset = YUV_HEADER + yuvSize(width, height);
        expect(bytes.length).toBe(offset + pixels);
        check(samples.map(i => bytes[offset + i] ?? -1000), bands, 1);
      }
    } finally { await frames.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 15_000);
