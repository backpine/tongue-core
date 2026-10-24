// Separable resampling with a Lanczos-3 kernel. When shrinking, the kernel is stretched by the
// scale factor so every source pixel contributes (a proper low-pass, no aliasing); when growing
// it stays at its natural width. Work is done on premultiplied floats so transparent pixels
// can't bleed their color into opaque neighbours.
import { CodecError } from "./png.ts";
import type { RgbaImage } from "./types.ts";

const LOBES = 3;

const clamp = (value: number) => {
  const v = Math.round(value);
  return v < 0 ? 0 : v > 255 ? 255 : v;
};

function lanczos(x: number): number {
  if (x === 0) return 1;
  if (x <= -LOBES || x >= LOBES) return 0;
  const px = Math.PI * x;
  return (LOBES * Math.sin(px) * Math.sin(px / LOBES)) / (px * px);
}

/** For each output index: the first source index and the normalized weights that follow it. */
interface Taps {
  readonly start: Int32Array;
  readonly count: Int32Array;
  readonly weights: Float32Array;
  readonly stride: number;
}

function taps(inSize: number, outSize: number): Taps {
  const scale = inSize / outSize;
  const stretch = Math.max(scale, 1);
  const support = LOBES * stretch;
  const stride = Math.ceil(support) * 2 + 1;
  const start = new Int32Array(outSize);
  const count = new Int32Array(outSize);
  const weights = new Float32Array(outSize * stride);
  for (let i = 0; i < outSize; i++) {
    const center = (i + 0.5) * scale - 0.5;
    const first = Math.max(0, Math.ceil(center - support));
    const last = Math.min(inSize - 1, Math.floor(center + support));
    let total = 0;
    for (let j = first; j <= last; j++) {
      const w = lanczos((j - center) / stretch);
      weights[i * stride + j - first] = w;
      total += w;
    }
    // Normalize so flat areas stay exactly flat (taps clipped at the edges included).
    for (let j = 0; j <= last - first; j++) weights[i * stride + j] = (weights[i * stride + j] ?? 0) / total;
    start[i] = first;
    count[i] = last - first + 1;
  }
  return { start, count, weights, stride };
}

export function resizeImage(image: RgbaImage, width: number, height: number): RgbaImage {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new CodecError("resize", `bad target size ${width}×${height}`);
  }
  if (image.data.length !== image.width * image.height * 4) throw new CodecError("resize", "pixel buffer does not match the image size");
  if (width === image.width && height === image.height) return { width, height, data: image.data.slice() };

  const src = image.data;
  const premultiplied = new Float32Array(image.width * image.height * 4);
  for (let i = 0; i < src.length; i += 4) {
    const a = (src[i + 3] ?? 0) / 255;
    premultiplied[i] = (src[i] ?? 0) * a;
    premultiplied[i + 1] = (src[i + 1] ?? 0) * a;
    premultiplied[i + 2] = (src[i + 2] ?? 0) * a;
    premultiplied[i + 3] = src[i + 3] ?? 0;
  }

  // Horizontal pass: image.width × image.height → width × image.height.
  const h = taps(image.width, width);
  const wide = new Float32Array(width * image.height * 4);
  for (let y = 0; y < image.height; y++) {
    const row = y * image.width * 4;
    for (let x = 0; x < width; x++) {
      const first = h.start[x] ?? 0;
      const n = h.count[x] ?? 0;
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < n; k++) {
        const w = h.weights[x * h.stride + k] ?? 0;
        const s = row + (first + k) * 4;
        r += (premultiplied[s] ?? 0) * w;
        g += (premultiplied[s + 1] ?? 0) * w;
        b += (premultiplied[s + 2] ?? 0) * w;
        a += (premultiplied[s + 3] ?? 0) * w;
      }
      const o = (y * width + x) * 4;
      wide[o] = r; wide[o + 1] = g; wide[o + 2] = b; wide[o + 3] = a;
    }
  }

  // Vertical pass, then back to straight alpha. Lanczos overshoots slightly at hard edges, so
  // clamp alpha first and color to what that alpha allows.
  const v = taps(image.height, height);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const first = v.start[y] ?? 0;
    const n = v.count[y] ?? 0;
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < n; k++) {
        const w = v.weights[y * v.stride + k] ?? 0;
        const s = ((first + k) * width + x) * 4;
        r += (wide[s] ?? 0) * w;
        g += (wide[s + 1] ?? 0) * w;
        b += (wide[s + 2] ?? 0) * w;
        a += (wide[s + 3] ?? 0) * w;
      }
      const o = (y * width + x) * 4;
      const alpha = a < 0 ? 0 : a > 255 ? 255 : a;
      if (alpha < 0.5) {
        data[o] = 0; data[o + 1] = 0; data[o + 2] = 0; data[o + 3] = 0;
        continue;
      }
      // Premultiplied p = c·a/255, so c = p·255/a.
      const k = 255 / alpha;
      data[o] = clamp(r * k);
      data[o + 1] = clamp(g * k);
      data[o + 2] = clamp(b * k);
      data[o + 3] = Math.round(alpha);
    }
  }
  return { width, height, data };
}
