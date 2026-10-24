// PNG decoder. The zlib stream is inflated by an injected function (node:zlib at import time),
// everything else — chunk parsing, unfiltering, Adam7, bit unpacking, palettes — is ours.
import type { RgbaImage } from "./types.ts";

export type Codec = "png" | "jpeg" | "qoi" | "wav" | "resize";

/** Malformed or unsupported input to one of the import-time codecs. */
export class CodecError extends Error {
  override readonly name = "CodecError";
  constructor(readonly codec: Codec, message: string) {
    super(`${codec}: ${message}`);
  }
}

const fail = (message: string): never => {
  throw new CodecError("png", message);
};

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

// CRC-32 (ISO 3309), used on the small critical chunks only: IDAT integrity is already
// covered by zlib's Adler-32.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = (CRC_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface Header {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly colorType: number;
  readonly interlaced: boolean;
}

const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS: Readonly<Record<number, ReadonlyArray<number>>> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

// Adam7: x start, y start, x step, y step for each of the seven passes.
const ADAM7: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
];

export function decodePng(bytes: Uint8Array, inflate: (zlib: Uint8Array) => Uint8Array): RgbaImage {
  if (bytes.length < 8 || SIGNATURE.some((b, i) => bytes[i] !== b)) fail("not a PNG file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let header: Header | undefined;
  let palette: Uint8Array | undefined;
  let transparency: Uint8Array | undefined;
  const idat: Array<Uint8Array> = [];
  let idatLength = 0;

  for (let at = 8; ; ) {
    if (at + 12 > bytes.length) fail("truncated chunk");
    const length = view.getUint32(at);
    const type = String.fromCharCode(bytes[at + 4] ?? 0, bytes[at + 5] ?? 0, bytes[at + 6] ?? 0, bytes[at + 7] ?? 0);
    const start = at + 8;
    const end = start + length;
    if (length > 0x7fffffff || end + 4 > bytes.length) fail(`chunk ${type} runs past the end of the file`);
    const critical = type === "IHDR" || type === "PLTE" || type === "tRNS";
    if (critical && crc32(bytes, at + 4, end) !== view.getUint32(end)) fail(`bad CRC in ${type}`);
    const data = bytes.subarray(start, end);

    if (type === "IHDR") {
      if (length !== 13) fail("IHDR has the wrong length");
      const colorType = data[9] ?? 0;
      const depth = data[8] ?? 0;
      if (!(colorType in CHANNELS)) fail(`unknown color type ${colorType}`);
      if (!(DEPTHS[colorType] ?? []).includes(depth)) fail(`bit depth ${depth} is invalid for color type ${colorType}`);
      if (data[10] !== 0 || data[11] !== 0) fail("unknown compression or filter method");
      const interlace = data[12] ?? 0;
      if (interlace > 1) fail(`unknown interlace method ${interlace}`);
      header = { width: view.getUint32(start), height: view.getUint32(start + 4), depth, colorType, interlaced: interlace === 1 };
      if (header.width === 0 || header.height === 0) fail("zero-sized image");
      if (header.width * header.height > 1 << 28) fail("image is too large");
    } else if (type === "PLTE") {
      if (length % 3 !== 0 || length === 0 || length > 768) fail("bad palette length");
      palette = data;
    } else if (type === "tRNS") {
      transparency = data;
    } else if (type === "IDAT") {
      idat.push(data);
      idatLength += length;
    } else if (type === "IEND") {
      break;
    } else if (((bytes[at + 4] ?? 0) & 0x20) === 0) {
      // Uppercase first letter: a critical chunk we don't know, so the image can't be shown right.
      fail(`unsupported critical chunk ${type}`);
    }
    at = end + 4;
  }

  if (header === undefined) return fail("missing IHDR");
  if (idat.length === 0) fail("missing IDAT");
  if (header.colorType === 3 && palette === undefined) fail("palette image without PLTE");

  const compressed = new Uint8Array(idatLength);
  let offset = 0;
  for (const part of idat) {
    compressed.set(part, offset);
    offset += part.length;
  }
  const raw = inflate(compressed);

  const channels = CHANNELS[header.colorType] ?? 1;
  const bitsPerPixel = channels * header.depth;
  const out = new Uint8Array(header.width * header.height * 4);
  const passes: ReadonlyArray<readonly [number, number, number, number]> = header.interlaced ? ADAM7 : [[0, 0, 1, 1]];
  const pixel = pixelReader(header, palette, transparency);

  let cursor = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const width = header.width > x0 ? Math.ceil((header.width - x0) / dx) : 0;
    const height = header.height > y0 ? Math.ceil((header.height - y0) / dy) : 0;
    if (width === 0 || height === 0) continue;
    const stride = Math.ceil((width * bitsPerPixel) / 8);
    const size = (stride + 1) * height;
    if (cursor + size > raw.length) fail("image data is shorter than the image");
    const rows = unfilter(raw.subarray(cursor, cursor + size), stride, height, Math.max(1, bitsPerPixel >> 3));
    cursor += size;
    for (let y = 0; y < height; y++) {
      const row = y * stride;
      const target = ((y0 + y * dy) * header.width + x0) * 4;
      for (let x = 0; x < width; x++) pixel(rows, row, x, out, target + x * dx * 4);
    }
  }
  return { width: header.width, height: header.height, data: out };
}

// Reverses the per-row filters in place on a copy (filter byte stripped). `bpp` is the byte
// distance to the "left" pixel, at least one byte even for sub-byte depths.
function unfilter(data: Uint8Array, stride: number, height: number, bpp: number): Uint8Array {
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (stride + 1)] ?? 0;
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    const up = row - stride;
    for (let i = 0; i < stride; i++) {
      const x = data[src + i] ?? 0;
      const a = i >= bpp ? out[row + i - bpp] ?? 0 : 0;
      const b = y > 0 ? out[up + i] ?? 0 : 0;
      const c = y > 0 && i >= bpp ? out[up + i - bpp] ?? 0 : 0;
      let value: number;
      switch (filter) {
        case 0: value = x; break;
        case 1: value = x + a; break;
        case 2: value = x + b; break;
        case 3: value = x + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          value = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default: return fail(`unknown filter type ${filter}`);
      }
      out[row + i] = value & 0xff;
    }
  }
  return out;
}

type PixelReader = (rows: Uint8Array, row: number, x: number, out: Uint8Array, at: number) => void;

// Builds the function that turns sample x of an unfiltered row into one RGBA pixel.
function pixelReader(header: Header, palette: Uint8Array | undefined, trns: Uint8Array | undefined): PixelReader {
  const { depth, colorType } = header;
  const max = (1 << Math.min(depth, 8)) - 1;
  const u16 = (data: Uint8Array, i: number) => ((data[i] ?? 0) << 8) | (data[i + 1] ?? 0);
  // A sample: the full 16-bit value (for tRNS matching) and its 8-bit form (high byte).
  const sample = (rows: Uint8Array, row: number, index: number): number => {
    if (depth === 8) return rows[row + index] ?? 0;
    if (depth === 16) return u16(rows, row + index * 2);
    const bit = index * depth;
    return ((rows[row + (bit >> 3)] ?? 0) >> (8 - depth - (bit & 7))) & max;
  };
  const to8 = (value: number) => (depth === 16 ? value >> 8 : depth === 8 ? value : Math.round((value * 255) / max));
  const key = (i: number) => (trns !== undefined && trns.length >= i * 2 + 2 ? u16(trns, i * 2) : -1);

  switch (colorType) {
    case 0: {
      const gray = key(0);
      return (rows, row, x, out, at) => {
        const v = sample(rows, row, x);
        const g = to8(v);
        out[at] = g; out[at + 1] = g; out[at + 2] = g;
        out[at + 3] = v === gray ? 0 : 255;
      };
    }
    case 2: {
      const kr = key(0), kg = key(1), kb = key(2);
      return (rows, row, x, out, at) => {
        const r = sample(rows, row, x * 3), g = sample(rows, row, x * 3 + 1), b = sample(rows, row, x * 3 + 2);
        out[at] = to8(r); out[at + 1] = to8(g); out[at + 2] = to8(b);
        out[at + 3] = r === kr && g === kg && b === kb ? 0 : 255;
      };
    }
    case 3: {
      const colors = palette ?? new Uint8Array(0);
      const count = colors.length / 3;
      return (rows, row, x, out, at) => {
        const i = sample(rows, row, x);
        if (i >= count) fail(`palette index ${i} out of range`);
        out[at] = colors[i * 3] ?? 0; out[at + 1] = colors[i * 3 + 1] ?? 0; out[at + 2] = colors[i * 3 + 2] ?? 0;
        out[at + 3] = trns !== undefined && i < trns.length ? trns[i] ?? 255 : 255;
      };
    }
    case 4:
      return (rows, row, x, out, at) => {
        const g = to8(sample(rows, row, x * 2));
        out[at] = g; out[at + 1] = g; out[at + 2] = g;
        out[at + 3] = to8(sample(rows, row, x * 2 + 1));
      };
    default:
      return (rows, row, x, out, at) => {
        out[at] = to8(sample(rows, row, x * 4)); out[at + 1] = to8(sample(rows, row, x * 4 + 1));
        out[at + 2] = to8(sample(rows, row, x * 4 + 2)); out[at + 3] = to8(sample(rows, row, x * 4 + 3));
      };
  }
}
