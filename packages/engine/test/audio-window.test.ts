import { expect, test } from "bun:test";
import { mixWindow, type ClipAudio } from "../src/audio/mix.ts";
import { AssetShelf } from "../src/assets/store.ts";
import { writeWav } from "../src/assets/codecs/wav.ts";
import { audio, collectAssetsSync } from "@tongue-core/film";

test("segmented audio rejects timing metadata that disagrees with the decoded file", () => {
  const asset = collectAssetsSync(() => audio("voice.wav", { name: "segmented-invalid" })).value;
  const shelf = new AssetShelf();
  shelf.add(asset, "audio/segmented-invalid/info.json", new TextEncoder().encode(JSON.stringify({ sampleRate: 48000, channels: 2, segments: [{ first: 0, samples: 100 }] })));
  shelf.add(asset, "audio/segmented-invalid/00000.wav", writeWav({ sampleRate: 48000, channels: [new Float32Array(90), new Float32Array(90)] }));
  expect(() => shelf.audioWindow(asset.name, 0, 0.001)).toThrow("length");
});

test("a decoded source window preserves exact samples at fractional trims and frame rates", () => {
  const channel = Float32Array.from({ length: 400_000 }, (_, index) => (index % 997) / 997 - 0.5);
  const full = { sampleRate: 48000, channels: [channel, channel] };
  const window = { sampleRate: 48000, channels: full.channels.map((part) => part.slice(1000, 399_000)), offset: 1000 };
  for (const speed of [1, 0.75, 2]) {
    const clip: ClipAudio = { pcm: full, start: 0, end: 90, in: 1 / 7, speed, gain: -6, fadeIn: 4, fadeOut: 8 };
    const input = { fps: 29.97, sounds: [], from: 31, to: 75 };
    expect(mixWindow({ ...input, clips: [{ ...clip, pcm: window }] })).toEqual(mixWindow({ ...input, clips: [clip] }));
  }
});
