import { expect, test } from "bun:test";
import { join } from "node:path";
import { BunFileSystem } from "@effect/platform-bun";
import { Effect, FileSystem } from "effect";
import { mix, SAMPLE_RATE, writeWav, type SoundEvent } from "@tongue-core/engine";
import { writeMixWindows } from "../src/sound/windowed.ts";

test("bounded mixing matches every PCM byte across trim, click, fade and dither boundaries", () =>
  Effect.runPromise(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const channel = Float32Array.from({ length: SAMPLE_RATE * 11 }, (_, n) => ((n % 601) - 300) / 900);
    for (const fps of [24, 25, 30, 60]) {
      const start = 3, end = fps * 9 + 1, frames = 10 * fps;
      const pcm = { channels: [channel], sampleRate: SAMPLE_RATE };
      const clips = [{ pcm, start: 1, end: frames, speed: 1, gain: -3, in: 0.25, fadeIn: 8, fadeOut: 60 }];
      const sounds: SoundEvent[] = [{ kind: "key", at: 2.8 }, { kind: "click", at: start + 4 * fps - 0.5 }];
      const source = writeWav(mix({ frames, fps, clips, sounds }));
      const path = join(dir, fps + ".wav");
      yield* writeMixWindows(path, fps, start, end, clips, range => sounds.filter(s => s.at >= range.from && s.at < range.to));
      const bytes = Buffer.from(yield* fs.readFile(path));
      expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8);
      expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
      const stride = 4 * SAMPLE_RATE / fps;
      expect(bytes.subarray(44).equals(source.subarray(44 + start * stride, 44 + end * stride))).toBe(true);
    }
  }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer))), 15000);
