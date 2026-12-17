// The native media contract: what the renderer needs from the audio and inspect tools. Not a test
// file on its own: each platform package that ships media tools runs it from its test/ folder
// (media-linux-x64 on Linux, renderer-apple on macOS), so it runs on the host that has them.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem } from "effect";
import { NativeMedia, makeMedia } from "../../src/index.ts";

const assets = join(import.meta.dir, "../../../../tools/certify/assets");
const packets = join(import.meta.dir, "../fixtures");
const output = process.env["TONGUE_EVIDENCE"];

test("read, demux and prepare by content without a software video decoder", async () => {
  const program = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const media = yield* makeMedia({ cache: dir });
    const alpha = join(assets, "stripe.webm");
    const [video] = (yield* media.inspect(alpha, 0)).streams;
    expect(video?.masks).toBe(30);
    const first = video?.packets?.[0];
    if (!first) throw new Error("missing mask");
    const packet = yield* media.demux(alpha, first);
    expect(packet.bytes.length).toBeGreaterThan(0);
    expect(packet.mask?.length).toBeGreaterThan(0);
    const [variable] = (yield* media.inspect(join(assets, "variable.mp4"), 9)).streams;
    expect(variable?.packets?.length).toBe(31);
    expect(new Set(variable?.packets?.map(p => p.duration)).size).toBeGreaterThan(1);
    const mono = yield* media.prepare(join(import.meta.dir, "../../../sdk/test/fixtures/tiny/media/tone.m4a"));
    const decoded = Buffer.from(yield* fs.readFile(mono.path));
    expect(decoded.length).toBe(44 + 48000 * 4);
    let maximum = 0, difference = 0;
    for (let i = 44; i < decoded.length; i += 4) {
      maximum = Math.max(maximum, Math.abs(decoded.readInt16LE(i)));
      difference = Math.max(difference, Math.abs(decoded.readInt16LE(i) - decoded.readInt16LE(i + 2)));
    }
    expect(maximum).toBeGreaterThan(500);
    expect(difference).toBe(0);
    const path = join(dir, "source");
    yield* fs.copyFile(join(assets, "tones.wav"), path);
    const cold = yield* media.prepare(path);
    expect(cold.hit).toBe(false);
    expect((yield* media.prepare(path)).hit).toBe(true);
    const pcm = yield* fs.readFile(cold.path);
    expect(pcm.length).toBe(44 + 48000 * 4);
    yield* fs.writeFileString(cold.path, "damaged");
    expect((yield* media.prepare(path)).hit).toBe(false);
    expect(yield* fs.readFile(cold.path)).toEqual(pcm);
    yield* fs.copyFile(join(assets, "ticks.flac"), path);
    const newer = yield* media.prepare(path);
    expect(newer.path).not.toBe(cold.path);
    const ticks = yield* fs.readFile(newer.path);
    const samples = new DataView(ticks.buffer, ticks.byteOffset + 44);
    for (const n of [0, 12000, 24000, 36000]) {
      expect(samples.getInt16(n * 4, true)).toBeGreaterThan(20000);
      expect(samples.getInt16(n * 4 + 2, true)).toBe(0);
      expect(samples.getInt16((n + 6000) * 4 + 2, true)).toBeGreaterThan(14000);
    }
    yield* fs.writeFileString(path, "bad");
    expect(yield* Effect.isFailure(media.prepare(path))).toBe(true);
    expect(yield* Effect.isFailure(media.demux(path, first))).toBe(true);
    expect(yield* Effect.isFailure(media.readRange(alpha, 0, 2 ** 30))).toBe(true);
    expect(yield* Effect.isFailure(makeMedia({ bin: dir, cache: dir }))).toBe(true);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(BunServices.layer)));
}, 30000);

test("mix, AAC edit, fast start, AVC and HEVC packaging with recovery after a failed job", async () => {
  const program = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = output ?? (yield* fs.makeTempDirectoryScoped());
    const run = Effect.gen(function* () {
      const media = yield* NativeMedia;
      const tone = yield* media.prepare(join(assets, "tones.wav"));
      const ticks = yield* media.prepare(join(assets, "ticks.flac"));
      const mix = yield* media.mix([{ ...tone, gain: 0.5 }, { ...ticks, gain: 0.75 }], 48000, join(dir, "mix.wav"));
      const a = yield* fs.readFile(mix);
      const pcm = new DataView(a.buffer, a.byteOffset + 44);
      expect(pcm.getInt16(0, true)).toBeGreaterThan(15000);
      const audio = yield* media.encode(mix, 0, 48000, join(dir, "audio.bin"));
      expect(yield* Effect.isFailure(media.encode(mix, 0, 48001, audio))).toBe(true);
      expect(yield* Effect.isFailure(media.mix([], 0, mix))).toBe(true);
      const codecs: Array<"h264" | "hevc"> = ["h264", "hevc"];
      for (const codec of codecs) {
        const dest = join(dir, codec + ".mp4");
        const video = [join(packets, codec === "h264" ? "264.bin" : "265.bin")];
        const movie = { video, audio, codec, frames: 30, width: 160, height: 90, fps: 30 };
        yield* fs.writeFileString(dest, "keep");
        expect(yield* Effect.isFailure(media.packageMovie({ ...movie, video: [audio] }, dest))).toBe(true);
        expect(yield* fs.readFileString(dest)).toBe("keep");
        expect(yield* Effect.isFailure(media.packageMovie({ ...movie, frames: 29 }, dest))).toBe(true);
        yield* media.packageMovie(movie, dest);
        const [v, s] = (yield* media.inspect(dest, 0)).streams;
        expect(v?.codec_name).toBe(codec);
        expect(v?.keyframes).toBe(2);
        expect(v?.packets?.map(p => p.pts)).toEqual(Array.from({ length: 30 }, (_, i) => i * 1600));
        expect(s?.codec_name).toBe("aac");
        expect(s?.duration_ts).toBe(48000);
        expect(s?.packets?.[0]?.pts).toBeLessThan(0);
        const opened = yield* media.prepare(dest);
        const samples = Buffer.from(yield* fs.readFile(opened.path));
        expect(samples.length).toBe(a.length);
        // Look for channel swaps or priming drift at the beginning, middle and final second.
        for (const start of [0, 24000, 42000]) {
          for (const channel of [0, 1]) {
            let error = 0;
            for (let i = start; i < start + 6000; i++) {
              const at = i * 4 + channel * 2;
              error += (samples.readInt16LE(44 + at) - pcm.getInt16(at, true)) ** 2;
            }
            expect(Math.sqrt(error / 6000)).toBeLessThan(800);
          }
        }
        const bytes = Buffer.from(yield* fs.readFile(dest));
        expect(bytes.indexOf("moov")).toBeLessThan(bytes.indexOf("mdat"));
        expect(bytes.indexOf("co64")).toBeGreaterThan(0);
      }
      expect((yield* fs.readDirectory(dir)).some(x => x.startsWith(".media-"))).toBe(false);
    });
    yield* run.pipe(Effect.provide(NativeMedia.layer({ cache: dir })));
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(BunServices.layer)));
}, 30000);

test("a six minute stem is streamed and an excessive request cannot overwrite it", async () => {
  const program = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const media = yield* makeMedia({ cache: dir });
    const tone = yield* media.prepare(join(assets, "tones.wav"));
    const original = Buffer.from(yield* fs.readFile(tone.path));
    const long = join(dir, "six.wav");
    const count = 360 * 48000;
    original.writeUInt32LE(36 + count * 4, 4);
    original.writeUInt32LE(count * 4, 40);
    yield* fs.writeFile(long, original);
    yield* fs.truncate(long, 44 + count * 4);
    const { path } = yield* media.prepare(long);
    const index = yield* media.inspect(path);
    expect(index.streams[0]?.duration_ts).toBe(count);
    expect(yield* Effect.isFailure(media.mix([{ path, gain: 1 }], 7201 * 48000, long))).toBe(true);
    const encoded = yield* media.encode(path, count - 48000, 48000, join(dir, "tail.aac"));
    expect((yield* fs.readFile(encoded)).length).toBeGreaterThan(100);
    expect((yield* media.inspect(long)).streams[0]?.duration_ts).toBe(count);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(BunServices.layer)));
}, 30000);

test("a failed proxy batch publishes no segments and a complete retry is independently seekable", () =>
  Effect.runPromise(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const input = yield* fs.makeTempDirectoryScoped();
    const dir = yield* fs.makeTempDirectoryScoped();
    const media = yield* makeMedia({ cache: input });
    const batch = { input, segment: 30, frames: 90, width: 160, height: 90 };
    const add = (name: string) => fs.copyFile(join(packets, "264.bin"), join(input, name + ".bin"));
    yield* add("00000");
    yield* add("00001");
    expect(yield* Effect.isFailure(media.packageProxy(batch, dir))).toBe(true);
    expect(yield* fs.readDirectory(dir)).toEqual([]);
    yield* add("00002");
    yield* media.packageProxy(batch, dir);
    const names = (yield* fs.readDirectory(dir)).sort();
    expect(names).toEqual(["00000.mp4", "00001.mp4", "00002.mp4"]);
    for (const name of names) {
      const [track] = (yield* media.inspect(join(dir, name), 0)).streams;
      expect(track?.nb_frames).toBe("30");
      expect(track?.packets?.[0]?.key).toBe(true);
    }
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer))), 15000);
