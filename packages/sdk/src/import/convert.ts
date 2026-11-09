import { brotliDecompressSync, inflateSync } from "node:zlib";
import { decodeJpeg, decodePng, encodeQoi, parseFont, resizeImage, woff2ToSfnt, type RgbaImage } from "@tongue-core/engine";

// Pure conversions from source files to what the engine reads: fonts to TrueType, photos to QOI at
// the size the film needs. (Media that needs ffmpeg is in media.ts.)

/** A font file (TTF, OTF or WOFF2) as TrueType bytes, checked by parsing it. */
export function fontToTtf(bytes: Uint8Array): Uint8Array {
  const tag = String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0);
  const sfnt = tag === "wOF2" ? woff2ToSfnt(bytes, (b) => new Uint8Array(brotliDecompressSync(b))) : bytes;
  parseFont(sfnt); // fail at import, not at render
  return sfnt;
}

/** Decodes the image formats the engine reads itself; null for the rest (ffmpeg decodes those). */
export function decodeImage(bytes: Uint8Array, extension: string): RgbaImage | null {
  const png = bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
  const jpeg = bytes[0] === 255 && bytes[1] === 216;
  if (png || extension === ".png") return decodePng(bytes, (z) => new Uint8Array(inflateSync(z)));
  if (jpeg || extension === ".jpg" || extension === ".jpeg") return decodeJpeg(bytes);
  return null;
}

/** Shrinks an image so its longest edge is at most `maxSize`, then encodes it as QOI. */
export function imageToQoi(image: RgbaImage, maxSize: number): Uint8Array {
  const longest = Math.max(image.width, image.height);
  if (longest <= maxSize) return encodeQoi(image);
  const k = maxSize / longest;
  return encodeQoi(resizeImage(image, Math.max(1, Math.round(image.width * k)), Math.max(1, Math.round(image.height * k))));
}

/** The size that fits within `maxSize` on its longest edge, even on both sides (for video). */
export function fitEven(width: number, height: number, maxSize: number): { readonly width: number; readonly height: number } {
  const k = Math.min(1, maxSize / Math.max(width, height));
  const even = (v: number) => Math.max(2, Math.round((v * k) / 2) * 2);
  return { width: even(width), height: even(height) };
}
