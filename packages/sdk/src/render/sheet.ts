import { crc32, deflateSync, inflateSync } from "node:zlib";
import { decodePng } from "@tongue-core/engine";
import { Effect, FileSystem } from "effect";
import { messageOf, RenderFailure } from "../errors.ts";
import type { Still } from "./stills.ts";

function chunk(name: string, data: Uint8Array) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length);
  out.write(name, 4, "ascii");
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}

// Five rows of three bits per digit. Labels need no system fonts or external text renderer.
const digits = [0o75557, 0o26227, 0o71747, 0o71717, 0o55711, 0o74717, 0o74757, 0o71111, 0o75757, 0o75717];

function label(pixels: Uint8Array, stride: number, tile: number, width: number, height: number, frame: number) {
  const text = String(frame);
  const scale = Math.min(4, Math.floor(width / (text.length * 4 + 4)), Math.floor(height / 9));
  if (!scale) return;
  for (let y = 0; y < 7 * scale; y++) {
    for (let x = 0; x < (text.length * 4 + 1) * scale; x++) {
      const dx = Math.floor(x / scale) - 1;
      const dy = Math.floor(y / scale) - 1;
      const digit = digits[Number(text[Math.floor(dx / 4)])] ?? 0;
      const ink = dy >= 0 && dy < 5 && dx % 4 < 3 && (digit >> (14 - dy * 3 - dx % 4)) & 1;
      const p = tile + (y + scale) * stride + (x + scale) * 4;
      pixels.fill(ink ? 255 : 16, p, p + 3);
      pixels[p + 3] = 255;
    }
  }
}

const failure = (e: unknown) => new RenderFailure({ message: messageOf(e) });

/** Read only one tile at a time. Each PNG scanline starts with filter byte zero. */
export const writeSheet = Effect.fn("writeSheet")(function* (stills: readonly Still[], columns: number, out: string) {
  const fs = yield* FileSystem.FileSystem;
  const first = stills[0];
  if (!first || !Number.isInteger(columns) || columns < 1) return yield* failure("Invalid contact sheet");
  const read = Effect.fnUntraced(function* (tile: Still) {
    const bytes = yield* fs.readFile(tile.path);
    return yield* Effect.try({ try: () => decodePng(bytes, inflateSync), catch: failure });
  });
  const { width, height } = yield* read(first);
  const w = width * columns, h = height * Math.ceil(stills.length / columns);
  const stride = 1 + w * 4;
  if (stride * h > 256 * 1024 * 1024) return yield* failure("Contact sheet exceeds 256 MiB. Reduce scale or frame count.");
  const pixels = Buffer.alloc(stride * h);
  for (const [i, still] of stills.entries()) {
    const tile = yield* read(still);
    if (tile.width !== width || tile.height !== height) return yield* failure("Mismatched sheet tile sizes");
    const start = 1 + Math.floor(i / columns) * height * stride + i % columns * width * 4;
    for (let y = 0; y < height; y++)
      pixels.set(tile.data.subarray(y * width * 4, (y + 1) * width * 4), start + y * stride);
    label(pixels, stride, start, width, height, still.frame);
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) pixels[y * stride + 4 + x * 4] = 255;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w);
  header.writeUInt32BE(h, 4);
  header[8] = 8;
  header[9] = 6;
  const data = yield* Effect.try({ try: () => deflateSync(pixels, { level: 3 }), catch: failure });
  yield* fs.writeFile(out, Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header), chunk("IDAT", data), chunk("IEND", Buffer.alloc(0))]));
});
