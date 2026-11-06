// Codec tests. Synthetic cases are checked against values computed independently of the
// decoders; real files are checked against ffmpeg, libjpeg-turbo (through Pillow) and the
// JPEG tools when they are installed, and skipped when they are not.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { decodeJpeg } from "../src/assets/codecs/jpeg.ts";
import { CodecError, decodePng } from "../src/assets/codecs/png.ts";
import { decodeQoi, encodeQoi } from "../src/assets/codecs/qoi.ts";
import { resizeImage } from "../src/assets/codecs/resize.ts";
import type { RgbaImage } from "../src/assets/codecs/types.ts";
import { readWav, writeFloatWav, writeWav } from "../src/assets/codecs/wav.ts";

const IMAGES = join(import.meta.dir, "fixtures/images");
const inflate = (data: Uint8Array) => new Uint8Array(inflateSync(data));
const has = (tool: string) => Bun.which(tool) !== null;
const pillow = has("python3") && Bun.spawnSync(["python3", "-c", "import PIL"]).exitCode === 0;

function run(args: ReadonlyArray<string>): Uint8Array {
  const result = Bun.spawnSync([...args], { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${result.stderr.toString()}`);
  return new Uint8Array(result.stdout);
}

/** Largest and mean absolute difference over the RGB channels; `b` has `channels` per pixel. */
function difference(a: RgbaImage, b: Uint8Array, channels: number): { readonly max: number; readonly mean: number } {
  const pixels = a.width * a.height;
  expect(b.length).toBe(pixels * channels);
  let max = 0;
  let sum = 0;
  for (let p = 0; p < pixels; p++) {
    for (let c = 0; c < Math.min(channels, 4); c++) {
      const d = Math.abs((a.data[p * 4 + c] ?? 0) - (b[p * channels + c] ?? 0));
      if (d > max) max = d;
      sum += d;
    }
  }
  return { max, mean: sum / (pixels * Math.min(channels, 4)) };
}

const pillowRgb = (path: string) =>
  run(["python3", "-c", `import sys; from PIL import Image; sys.stdout.buffer.write(Image.open(${JSON.stringify(path)}).convert("RGB").tobytes())`]);

// ---------------------------------------------------------------------------------------------
// A small PNG writer used only to generate test inputs: every color type and bit depth, all
// five filters (cycled per row) and Adam7, so the decoder is checked against known pixels.

interface PngSpec {
  readonly width: number;
  readonly height: number;
  readonly colorType: number;
  readonly depth: number;
  readonly interlace: boolean;
  readonly palette?: Uint8Array;
  readonly trns?: Uint8Array;
  /** Raw sample values for pixel (x, y), one per channel, at the PNG's bit depth. */
  readonly samples: (x: number, y: number) => ReadonlyArray<number>;
}

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let c = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) c = (CRC[(c ^ (out[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  view.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
  return out;
}

function writePng(spec: PngSpec): Uint8Array {
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 })[spec.colorType] ?? 1;
  const passes: ReadonlyArray<readonly [number, number, number, number]> = spec.interlace
    ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    : [[0, 0, 1, 1]];
  const bpp = Math.max(1, (channels * spec.depth) >> 3);
  const parts: Array<number> = [];
  let filter = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const w = spec.width > x0 ? Math.ceil((spec.width - x0) / dx) : 0;
    const h = spec.height > y0 ? Math.ceil((spec.height - y0) / dy) : 0;
    if (w === 0 || h === 0) continue;
    const stride = Math.ceil((w * channels * spec.depth) / 8);
    let previous = new Uint8Array(stride);
    for (let y = 0; y < h; y++) {
      const row = new Uint8Array(stride);
      let bit = 0;
      for (let x = 0; x < w; x++) {
        for (const value of spec.samples(x0 + x * dx, y0 + y * dy)) {
          if (spec.depth === 16) {
            row[bit >> 3] = value >> 8;
            row[(bit >> 3) + 1] = value & 255;
          } else {
            row[bit >> 3] = (row[bit >> 3] ?? 0) | (value << (8 - spec.depth - (bit & 7)));
          }
          bit += spec.depth;
        }
      }
      const type = filter++ % 5;
      parts.push(type);
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? row[i - bpp] ?? 0 : 0;
        const b = previous[i] ?? 0;
        const c = i >= bpp ? previous[i - bpp] ?? 0 : 0;
        const p = a + b - c;
        const predictor = [0, a, b, (a + b) >> 1, Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c][type] ?? 0;
        parts.push(((row[i] ?? 0) - predictor) & 255);
      }
      previous = row;
    }
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, spec.width);
  view.setUint32(4, spec.height);
  ihdr.set([spec.depth, spec.colorType, 0, 0, spec.interlace ? 1 : 0], 8);
  const chunks = [chunk("IHDR", ihdr)];
  if (spec.palette !== undefined) chunks.push(chunk("PLTE", spec.palette));
  if (spec.trns !== undefined) chunks.push(chunk("tRNS", spec.trns));
  const idat = new Uint8Array(deflateSync(new Uint8Array(parts)));
  chunks.push(chunk("IDAT", idat.subarray(0, 7)), chunk("IDAT", idat.subarray(7)), chunk("IEND", new Uint8Array(0)));
  const total = 8 + chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  out.set([137, 80, 78, 71, 13, 10, 26, 10]);
  let at = 8;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

describe("png", () => {
  const W = 13;
  const H = 11;
  const scale = (v: number, depth: number) => (depth === 16 ? v >> 8 : depth === 8 ? v : Math.round((v * 255) / ((1 << depth) - 1)));
  const value = (x: number, y: number, c: number, depth: number) => ((x * 7 + y * 13 + c * 29) * (depth === 16 ? 997 : 1)) % (depth === 16 ? 65536 : 1 << depth);

  for (const interlace of [false, true]) {
    for (const depth of [1, 2, 4, 8, 16]) {
      test(`gray ${depth}-bit${interlace ? " interlaced" : ""}`, () => {
        const image = decodePng(writePng({ width: W, height: H, colorType: 0, depth, interlace, samples: (x, y) => [value(x, y, 0, depth)] }), inflate);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const g = scale(value(x, y, 0, depth), depth);
          expect([...image.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)]).toEqual([g, g, g, 255]);
        }
      });
    }
    for (const [colorType, depths] of [[2, [8, 16]], [4, [8, 16]], [6, [8, 16]]] satisfies ReadonlyArray<readonly [number, ReadonlyArray<number>]>) {
      for (const depth of depths) {
        test(`color type ${colorType} ${depth}-bit${interlace ? " interlaced" : ""}`, () => {
          const channels = colorType === 2 ? 3 : colorType === 4 ? 2 : 4;
          const samples = (x: number, y: number) => Array.from({ length: channels }, (_, c) => value(x, y, c, depth));
          const image = decodePng(writePng({ width: W, height: H, colorType, depth, interlace, samples }), inflate);
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const s = samples(x, y).map((v) => scale(v, depth));
            const [s0 = -1, s1 = -1, s2 = -1] = s;
            const expected = colorType === 2 ? [s0, s1, s2, 255] : colorType === 4 ? [s0, s0, s0, s1] : s;
            expect([...image.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)]).toEqual(expected);
          }
        });
      }
    }
    for (const depth of [1, 2, 4, 8]) {
      test(`palette ${depth}-bit with tRNS${interlace ? " interlaced" : ""}`, () => {
        const colors = 1 << depth;
        const palette = new Uint8Array(colors * 3).map((_, i) => (i * 37) & 255);
        const trns = new Uint8Array(Math.max(1, colors >> 1)).map((_, i) => (i * 61) & 255);
        const image = decodePng(writePng({ width: W, height: H, colorType: 3, depth, interlace, palette, trns, samples: (x, y) => [value(x, y, 0, depth)] }), inflate);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const i = value(x, y, 0, depth);
          const expected = [palette[i * 3] ?? -1, palette[i * 3 + 1] ?? -1, palette[i * 3 + 2] ?? -1, i < trns.length ? trns[i] ?? -1 : 255];
          expect([...image.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)]).toEqual(expected);
        }
      });
    }
  }

  test("tRNS color key makes matching pixels transparent", () => {
    const trns = new Uint8Array([0, 10, 0, 20, 0, 30]);
    const image = decodePng(writePng({ width: 2, height: 1, colorType: 2, depth: 8, interlace: false, trns, samples: (x) => (x === 0 ? [10, 20, 30] : [10, 20, 31]) }), inflate);
    expect([...image.data]).toEqual([10, 20, 30, 0, 10, 20, 31, 255]);
  });

  test("rejects bad input with CodecError", () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3]), inflate)).toThrow(CodecError);
    const good = writePng({ width: 2, height: 2, colorType: 0, depth: 8, interlace: false, samples: () => [9] });
    const corrupt = good.slice();
    corrupt[20] = (corrupt[20] ?? 0) ^ 1; // inside IHDR: CRC no longer matches
    expect(() => decodePng(corrupt, inflate)).toThrow(CodecError);
    expect(() => decodePng(good.slice(0, 40), inflate)).toThrow(CodecError);
  });

  test.skipIf(!has("ffmpeg"))("fixture PNGs match ffmpeg exactly", () => {
    for (const name of readdirSync(IMAGES).filter((n) => n.endsWith(".png"))) {
      const path = join(IMAGES, name);
      const image = decodePng(new Uint8Array(readFileSync(path)), inflate);
      const reference = run(["ffmpeg", "-v", "error", "-i", path, "-f", "rawvideo", "-pix_fmt", "rgba", "-"]);
      expect(difference(image, reference, 4).max).toBe(0);
    }
  });
});

describe("jpeg", () => {
  test.skipIf(!pillow)("fixture photos (progressive) match libjpeg-turbo", () => {
    for (const name of readdirSync(IMAGES).filter((n) => n.endsWith(".jpg"))) {
      const path = join(IMAGES, name);
      const image = decodeJpeg(new Uint8Array(readFileSync(path)));
      const { max, mean } = difference(image, pillowRgb(path), 3);
      expect(max).toBeLessThanOrEqual(4);
      expect(mean).toBeLessThan(0.2);
    }
  });

  // Every sampling layout, baseline and progressive, with and without restart intervals,
  // made by cjpeg from one photo and checked against libjpeg-turbo.
  test.skipIf(!pillow || !has("cjpeg") || !has("ffmpeg"))("sampling factors, progressive and restart markers", () => {
    const dir = mkdtempSync(join(tmpdir(), "reel-jpeg-"));
    const ppm = join(dir, "source.ppm");
    writeFileSync(ppm, run(["ffmpeg", "-v", "error", "-i", join(IMAGES, "tree-firewood.jpg"), "-vf", "crop=203:117:31:17", "-f", "image2", "-c:v", "ppm", "-"]));
    const variants: ReadonlyArray<ReadonlyArray<string>> = [
      ["-sample", "1x1"], ["-sample", "2x1"], ["-sample", "1x2"], ["-sample", "2x2"], ["-grayscale"],
      ["-sample", "2x2", "-progressive"], ["-sample", "2x1", "-progressive", "-restart", "1"], ["-sample", "2x2", "-restart", "2"],
      ["-sample", "1x1", "-progressive", "-restart", "3B"], ["-grayscale", "-progressive"],
    ];
    for (const flags of variants) {
      const path = join(dir, `${flags.join("_")}.jpg`);
      writeFileSync(path, run(["cjpeg", "-quality", "85", ...flags, ppm]));
      const image = decodeJpeg(new Uint8Array(readFileSync(path)));
      const { max } = difference(image, pillowRgb(path), 3);
      expect({ flags: flags.join(" "), max: max <= 4 }).toEqual({ flags: flags.join(" "), max: true });
    }
  });

  test("rejects bad input with CodecError", () => {
    expect(() => decodeJpeg(new Uint8Array([0, 1, 2]))).toThrow(CodecError);
    expect(() => decodeJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toThrow(CodecError);
    const photo = new Uint8Array(readFileSync(join(IMAGES, "tree-stump-snow.jpg")));
    // A truncated file still decodes (the missing data reads as zeros), like libjpeg.
    expect(decodeJpeg(photo.slice(0, Math.floor(photo.length * 0.6))).width).toBe(560);
  });
});

describe("qoi", () => {
  test("round trip exercises every op", () => {
    const width = 97;
    const height = 41;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const x = i % width;
      const y = Math.floor(i / width);
      const run = y < 5; // long runs (> 62 pixels across rows)
      data.set(run ? [12, 34, 56, 255] : [(x * 3 + y) & 255, (x + y * 2) & 255, (x * x) & 255, x % 7 === 0 ? (y * 40) & 255 : 255], i * 4);
    }
    const image = { width, height, data };
    const encoded = encodeQoi(image);
    const decoded = decodeQoi(encoded);
    expect(decoded.width).toBe(width);
    expect(decoded.height).toBe(height);
    expect(decoded.data).toEqual(data);
    expect([...encoded.subarray(0, 4)]).toEqual([0x71, 0x6f, 0x69, 0x66]);
    expect(encoded[12]).toBe(4);
    expect(encoded[13]).toBe(0);
  });

  test("round trips a photo", () => {
    const photo = decodeJpeg(new Uint8Array(readFileSync(join(IMAGES, "tree-logs.jpg"))));
    const encoded = encodeQoi(photo);
    expect(decodeQoi(encoded).data).toEqual(photo.data);
    expect(encoded.length).toBeLessThan(photo.data.length);
  });

  test.skipIf(!has("ffmpeg"))("ffmpeg reads what we write", () => {
    const dir = mkdtempSync(join(tmpdir(), "reel-qoi-"));
    const photo = decodeJpeg(new Uint8Array(readFileSync(join(IMAGES, "tree-stump-snow.jpg"))));
    const path = join(dir, "photo.qoi");
    writeFileSync(path, encodeQoi(photo));
    expect(difference(photo, run(["ffmpeg", "-v", "error", "-i", path, "-f", "rawvideo", "-pix_fmt", "rgba", "-"]), 4).max).toBe(0);
  });

  test("rejects truncated data", () => {
    const encoded = encodeQoi({ width: 3, height: 3, data: new Uint8Array(36).map((_, i) => i * 7) });
    expect(() => decodeQoi(encoded.slice(0, 16))).toThrow(CodecError);
  });
});

describe("resize", () => {
  const solid = (width: number, height: number, rgba: ReadonlyArray<number>): RgbaImage => {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set(rgba, i * 4);
    return { width, height, data };
  };

  test("flat color stays exactly flat, down and up", () => {
    for (const [w, h] of [[7, 5], [300, 200], [1, 1]]) {
      const out = resizeImage(solid(64, 48, [200, 100, 50, 255]), w ?? 1, h ?? 1);
      for (let i = 0; i < out.data.length; i += 4) expect([...out.data.subarray(i, i + 4)]).toEqual([200, 100, 50, 255]);
    }
  });

  test("transparent pixels don't bleed their color", () => {
    // Left half opaque green, right half fully transparent but red underneath.
    const image = solid(16, 4, [255, 0, 0, 0]);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) image.data.set([0, 200, 0, 255], (y * 16 + x) * 4);
    for (const [w, h] of [[8, 2], [37, 9]]) {
      const out = resizeImage(image, w ?? 1, h ?? 1);
      for (let i = 0; i < out.data.length; i += 4) {
        if ((out.data[i + 3] ?? 0) > 0) expect(out.data[i] ?? 0).toBeLessThanOrEqual(1);
      }
    }
  });

  test("downscaling keeps the average and removes fine detail", () => {
    const width = 200;
    const image = solid(width, 1, [0, 0, 0, 255]);
    for (let x = 0; x < width; x++) image.data.set(x % 2 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 255], x * 4);
    const out = resizeImage(image, 20, 1);
    for (let i = 0; i < out.data.length; i += 4) expect(Math.abs((out.data[i] ?? 0) - 127.5)).toBeLessThan(8);
  });

  test("rejects bad sizes", () => {
    expect(() => resizeImage(solid(4, 4, [0, 0, 0, 255]), 0, 4)).toThrow(CodecError);
    expect(() => resizeImage(solid(4, 4, [0, 0, 0, 255]), 2.5, 4)).toThrow(CodecError);
  });
});

describe("wav", () => {
  const signal = (frames: number, channels: number) =>
    Array.from({ length: channels }, (_, c) => Float32Array.from({ length: frames }, (_, i) => Math.sin(i * 0.031 * (c + 1)) * 0.8));

  test("16-bit round trip stays within one LSB and is reproducible", () => {
    // Values already on the 16-bit grid come back within the ±1 LSB of the dither.
    const grid = signal(4800, 2).map((c) => c.map((v) => Math.round(v * 32768) / 32768));
    const written = writeWav({ sampleRate: 48000, channels: grid });
    expect(writeWav({ sampleRate: 48000, channels: grid })).toEqual(written);
    const read = readWav(written);
    expect(read.sampleRate).toBe(48000);
    expect(read.channels.length).toBe(2);
    grid.forEach((channel, c) => channel.forEach((v, i) => expect(Math.abs((read.channels[c]?.[i] ?? 9) - v)).toBeLessThanOrEqual(1 / 32768)));
  });

  test("32-bit float round trip is exact, past full scale too", () => {
    const channels = [...signal(4800, 2).map((c) => c.map((v) => v * 1.7)), Float32Array.from([0, -0, 1e-30, 3.25, -7.5])];
    for (const audio of [{ sampleRate: 48000, channels: channels.slice(0, 2) }, { sampleRate: 22050, channels: [channels[2] ?? new Float32Array(0)] }]) {
      const read = readWav(writeFloatWav(audio));
      expect(read.sampleRate).toBe(audio.sampleRate);
      expect(read.channels.length).toBe(audio.channels.length);
      audio.channels.forEach((c, i) => expect(Buffer.from((read.channels[i] ?? new Float32Array(0)).buffer).equals(Buffer.from(c.buffer))).toBe(true));
    }
    expect(() => writeFloatWav({ sampleRate: 48000, channels: [] })).toThrow(CodecError);
  });

  test("clips instead of wrapping", () => {
    const read = readWav(writeWav({ sampleRate: 8000, channels: [Float32Array.from([2, -2, 1.5, -1.5])] }));
    expect([...(read.channels[0] ?? [])].map((v) => Math.round(v * 32768))).toEqual([32767, -32768, 32767, -32768]);
  });

  test.skipIf(!has("ffmpeg"))("reads every sample format ffmpeg writes", () => {
    const dir = mkdtempSync(join(tmpdir(), "reel-wav-"));
    const formats: ReadonlyArray<readonly [string, number]> = [["pcm_u8", 2], ["pcm_s16le", 1], ["pcm_s24le", 2], ["pcm_s32le", 2], ["pcm_f32le", 2], ["pcm_f64le", 1], ["pcm_s24le", 6]];
    for (const [codec, channels] of formats) {
      const path = join(dir, `${codec}-${channels}.wav`);
      run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", `sine=frequency=441:sample_rate=44100:duration=0.25`, "-af", `pan=${channels}c|${Array.from({ length: channels }, (_, c) => `c${c}=${(0.9 - c * 0.1).toFixed(1)}*c0`).join("|")}`, "-c:a", codec, path]);
      const ours = readWav(new Uint8Array(readFileSync(path)));
      const reference = run(["ffmpeg", "-v", "error", "-i", path, "-f", "f64le", "-c:a", "pcm_f64le", "-"]);
      const view = new DataView(reference.buffer, reference.byteOffset, reference.byteLength);
      expect(ours.channels.length).toBe(channels);
      expect(ours.sampleRate).toBe(44100);
      const frames = reference.length / 8 / channels;
      expect(ours.channels[0]?.length).toBe(frames);
      let max = 0;
      for (let f = 0; f < frames; f++) for (let c = 0; c < channels; c++) max = Math.max(max, Math.abs((ours.channels[c]?.[f] ?? 9) - view.getFloat64((f * channels + c) * 8, true)));
      expect({ codec, channels, ok: max < 1e-6 }).toEqual({ codec, channels, ok: true });
    }
  });

  test("rejects non-WAV input", () => {
    expect(() => readWav(new Uint8Array(64))).toThrow(CodecError);
    expect(() => writeWav({ sampleRate: 48000, channels: [new Float32Array(3), new Float32Array(4)] })).toThrow(CodecError);
  });
});

test("the image fixtures are there", () => {
  expect(existsSync(IMAGES)).toBe(true);
});
