// QOI ("Quite OK Image"), the lossless format imported images are stored in: tiny to decode
// in the rasterizer and about as small as PNG for photos. https://qoiformat.org/qoi-specification.pdf
import { CodecError } from "./png.ts";
import type { RgbaImage } from "./types.ts";

const OP_INDEX = 0x00;
const OP_DIFF = 0x40;
const OP_LUMA = 0x80;
const OP_RUN = 0xc0;
const OP_RGB = 0xfe;
const OP_RGBA = 0xff;
const HEADER = 14;
const END = [0, 0, 0, 0, 0, 0, 0, 1];

const hash = (r: number, g: number, b: number, a: number) => (r * 3 + g * 5 + b * 7 + a * 11) & 63;
// Channel difference wrapped to a signed byte, as the format specifies.
const wrap = (d: number) => ((d + 128) & 255) - 128;

export function encodeQoi(image: RgbaImage): Uint8Array {
  const { width, height, data } = image;
  if (width < 1 || height < 1 || data.length !== width * height * 4) throw new CodecError("qoi", "pixel buffer does not match the image size");
  // Worst case is one OP_RGBA (5 bytes) per pixel.
  const out = new Uint8Array(HEADER + width * height * 5 + END.length);
  const view = new DataView(out.buffer);
  out.set([0x71, 0x6f, 0x69, 0x66]); // "qoif"
  view.setUint32(4, width);
  view.setUint32(8, height);
  out[12] = 4;
  out[13] = 0;

  const index = new Uint8Array(64 * 4);
  let p = HEADER;
  let run = 0;
  let pr = 0, pg = 0, pb = 0, pa = 255;
  const last = data.length - 4;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0, a = data[i + 3] ?? 0;
    if (r === pr && g === pg && b === pb && a === pa) {
      run++;
      if (run === 62 || i === last) {
        out[p++] = OP_RUN | (run - 1);
        run = 0;
      }
      continue;
    }
    if (run > 0) {
      out[p++] = OP_RUN | (run - 1);
      run = 0;
    }
    const slot = hash(r, g, b, a) * 4;
    if (index[slot] === r && index[slot + 1] === g && index[slot + 2] === b && index[slot + 3] === a) {
      out[p++] = OP_INDEX | (slot >> 2);
    } else {
      index[slot] = r; index[slot + 1] = g; index[slot + 2] = b; index[slot + 3] = a;
      if (a === pa) {
        const vr = wrap(r - pr), vg = wrap(g - pg), vb = wrap(b - pb);
        const vgr = vr - vg, vgb = vb - vg;
        if (vr > -3 && vr < 2 && vg > -3 && vg < 2 && vb > -3 && vb < 2) {
          out[p++] = OP_DIFF | ((vr + 2) << 4) | ((vg + 2) << 2) | (vb + 2);
        } else if (vgr > -9 && vgr < 8 && vg > -33 && vg < 32 && vgb > -9 && vgb < 8) {
          out[p++] = OP_LUMA | (vg + 32);
          out[p++] = ((vgr + 8) << 4) | (vgb + 8);
        } else {
          out[p++] = OP_RGB; out[p++] = r; out[p++] = g; out[p++] = b;
        }
      } else {
        out[p++] = OP_RGBA; out[p++] = r; out[p++] = g; out[p++] = b; out[p++] = a;
      }
    }
    pr = r; pg = g; pb = b; pa = a;
  }
  out.set(END, p);
  return out.slice(0, p + END.length);
}

export function decodeQoi(bytes: Uint8Array): RgbaImage {
  if (bytes.length < HEADER + END.length || bytes[0] !== 0x71 || bytes[1] !== 0x6f || bytes[2] !== 0x69 || bytes[3] !== 0x66) {
    throw new CodecError("qoi", "not a QOI file");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(4);
  const height = view.getUint32(8);
  if (width === 0 || height === 0 || width * height > 1 << 28) throw new CodecError("qoi", `bad size ${width}×${height}`);
  const data = new Uint8Array(width * height * 4);
  const index = new Uint8Array(64 * 4);
  const end = bytes.length - END.length;
  let p = HEADER;
  let run = 0;
  let r = 0, g = 0, b = 0, a = 255;
  for (let o = 0; o < data.length; o += 4) {
    if (run > 0) {
      run--;
    } else if (p < end) {
      const b1 = bytes[p++] ?? 0;
      if (b1 === OP_RGB) {
        r = bytes[p++] ?? 0; g = bytes[p++] ?? 0; b = bytes[p++] ?? 0;
      } else if (b1 === OP_RGBA) {
        r = bytes[p++] ?? 0; g = bytes[p++] ?? 0; b = bytes[p++] ?? 0; a = bytes[p++] ?? 0;
      } else if ((b1 & 0xc0) === OP_INDEX) {
        const slot = b1 * 4;
        r = index[slot] ?? 0; g = index[slot + 1] ?? 0; b = index[slot + 2] ?? 0; a = index[slot + 3] ?? 0;
      } else if ((b1 & 0xc0) === OP_DIFF) {
        r = (r + ((b1 >> 4) & 3) - 2) & 255;
        g = (g + ((b1 >> 2) & 3) - 2) & 255;
        b = (b + (b1 & 3) - 2) & 255;
      } else if ((b1 & 0xc0) === OP_LUMA) {
        const b2 = bytes[p++] ?? 0;
        const vg = (b1 & 0x3f) - 32;
        r = (r + vg - 8 + ((b2 >> 4) & 15)) & 255;
        g = (g + vg) & 255;
        b = (b + vg - 8 + (b2 & 15)) & 255;
      } else {
        run = b1 & 0x3f;
      }
      const slot = hash(r, g, b, a) * 4;
      index[slot] = r; index[slot + 1] = g; index[slot + 2] = b; index[slot + 3] = a;
    } else {
      throw new CodecError("qoi", "data ends before the last pixel");
    }
    data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = a;
  }
  return { width, height, data };
}
