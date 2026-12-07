// Decoded video. A decoder hands back planes of YUV (I420 from software decoders, NV12 from most
// hardware). The raster takes them as they are, in a tiny container (encodeYuvImage: a tag, the
// size, the planes packed), and turns them into RGBA itself; yuvToRgba is the same arithmetic in
// TypeScript. Integer arithmetic only, so the same frame gives the same bytes in Bun, every browser
// and every engine. BT.709, limited range: what import encodes proxies as. Chroma is shared by each
// 2×2 block (no filtering).

export type YuvFormat = "I420" | "NV12";

export interface YuvPlane {
  /** Where the plane starts in `data`, and the bytes from one row to the next. */
  readonly offset: number;
  readonly stride: number;
}

export interface YuvFrame {
  readonly format: YuvFormat;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  /** Y, then U and V (I420) or interleaved UV (NV12). */
  readonly planes: ReadonlyArray<YuvPlane>;
}

/** Bytes of a tightly packed 4:2:0 frame (I420 and NV12 are the same size). */
export function yuvSize(width: number, height: number): number {
  return width * height + 2 * Math.ceil(width / 2) * Math.ceil(height / 2);
}

/** The planes of a tightly packed frame (what ffmpeg's rawvideo yuv420p writes). */
export function packedPlanes(format: YuvFormat, width: number, height: number): ReadonlyArray<YuvPlane> {
  const cw = Math.ceil(width / 2), ch = Math.ceil(height / 2);
  return format === "I420"
    ? [{ offset: 0, stride: width }, { offset: width * height, stride: cw }, { offset: width * height + cw * ch, stride: cw }]
    : [{ offset: 0, stride: width }, { offset: width * height, stride: cw * 2 }];
}

const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

export function yuvToRgba(frame: YuvFrame): Uint8Array {
  const { width, height, data, format } = frame;
  const [yp, up, vp] = frame.planes;
  if (!yp || !up || (format === "I420" && !vp)) throw new Error(`A ${format} frame needs ${format === "I420" ? 3 : 2} planes.`);
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const yRow = yp.offset + y * yp.stride;
    const cRow = (y >> 1) * up.stride;
    for (let x = 0; x < width; x++) {
      const c = x >> 1;
      const Y = (data[yRow + x] ?? 16) - 16;
      const U = (format === "I420" ? data[up.offset + cRow + c] : data[up.offset + cRow + 2 * c]) ?? 128;
      const V = (format === "I420" ? data[(vp?.offset ?? 0) + (y >> 1) * (vp?.stride ?? 0) + c] : data[up.offset + cRow + 2 * c + 1]) ?? 128;
      const d = U - 128, e = V - 128;
      // BT.709 limited range, in 8.8 fixed point: 1.164, 1.793; 0.213, 0.533; 2.112.
      const l = 298 * Y + 128;
      const i = (y * width + x) * 4;
      out[i] = clamp8((l + 459 * e) >> 8);
      out[i + 1] = clamp8((l - 55 * d - 136 * e) >> 8);
      out[i + 2] = clamp8((l + 541 * d) >> 8);
      out[i + 3] = 255;
    }
  }
  return out;
}

/** Bytes before the planes in a YUV image: the tag ("i420", "nv12" or "i42a" for I420 with an 8-bit alpha plane), then width and height (u32, big-endian). */
export const YUV_HEADER = 12;

const tagOf = (bytes: Uint8Array) => String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0);

/** Whether `bytes` is a YUV image (encodeYuvImage), not a QOI file. */
export const isYuvImage = (bytes: Uint8Array): boolean => {
  if (bytes.length < YUV_HEADER) return false;
  const tag = tagOf(bytes);
  return tag === "i420" || tag === "nv12" || tag === "i42a";
};

/** A YUV image's size, from its header. */
export function yuvImageSize(bytes: Uint8Array): { readonly width: number; readonly height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(4), height: view.getUint32(8) };
}

/** The header of a YUV image, written into the start of `out`. */
export function writeYuvHeader(out: Uint8Array, format: YuvFormat | "I420A", width: number, height: number): void {
  const tag = format === "I420A" ? "i42a" : format === "I420" ? "i420" : "nv12";
  for (let i = 0; i < 4; i++) out[i] = tag.charCodeAt(i);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(4, width);
  view.setUint32(8, height);
}

/** A frame as the raster takes it: the tag, the size, then the planes packed (strides dropped). */
export function encodeYuvImage(frame: YuvFrame): Uint8Array {
  const { width, height, data, format } = frame;
  const cw = Math.ceil(width / 2), ch = Math.ceil(height / 2);
  const out = new Uint8Array(YUV_HEADER + yuvSize(width, height));
  writeYuvHeader(out, format, width, height);
  const rows = format === "I420" ? [[width, height], [cw, ch], [cw, ch]] : [[width, height], [cw * 2, ch]];
  let at = YUV_HEADER;
  frame.planes.forEach((plane, k) => {
    const [bytes = 0, count = 0] = rows[k] ?? [];
    for (let r = 0; r < count; r++, at += bytes) out.set(data.subarray(plane.offset + r * plane.stride, plane.offset + r * plane.stride + bytes), at);
  });
  return out;
}

/** Where each plane of a YUV image's frame starts in its bytes, for decoders that copy straight in. */
export function yuvImageLayout(format: YuvFormat, width: number, height: number): ReadonlyArray<YuvPlane> {
  return packedPlanes(format, width, height).map((p) => ({ offset: YUV_HEADER + p.offset, stride: p.stride }));
}
