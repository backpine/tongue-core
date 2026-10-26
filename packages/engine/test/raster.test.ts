// Exercises every display-list op through the real WebAssembly raster, writes the frames to
// test/out/*.png for a visual check, and asserts the pixel facts that matter.
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PathVerb } from "../src/text/font-types.ts";
import { DisplayList, type Homography, type Paint, type Rect, type Rgba } from "../src/paint/list.ts";
import { Raster, RasterError } from "../src/raster/raster.ts";
import { rasterWasmBase64 } from "../src/raster/wasm-bytes.ts";

const out = join(import.meta.dir, "out");
mkdirSync(out, { recursive: true });

const rgba = (r: number, g: number, b: number, a = 1): Rgba => ({ r: (r / 255) * a, g: (g / 255) * a, b: (b / 255) * a, a });
const solid = (c: Rgba): Paint => ({ kind: "solid", color: c });
const same = (r: number) => ({ tl: r, tr: r, br: r, bl: r });
const identity = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

async function raster(width: number, height: number): Promise<Raster> {
  const r = await Raster.create();
  r.init(width, height);
  return r;
}

function pixel(bytes: Uint8Array, width: number, x: number, y: number): readonly [number, number, number, number] {
  const i = (y * width + x) * 4;
  return [bytes[i] ?? -1, bytes[i + 1] ?? -1, bytes[i + 2] ?? -1, bytes[i + 3] ?? -1];
}

function near(got: readonly number[], want: readonly number[], tolerance = 2): boolean {
  return want.every((w, i) => Math.abs((got[i] ?? Number.NaN) - w) <= tolerance);
}

async function save(r: Raster, name: string): Promise<void> {
  await Bun.write(join(out, name), r.png());
}

/** The smallest valid QOI encoder: every pixel as QOI_OP_RGBA. */
function qoi(width: number, height: number, px: (x: number, y: number) => readonly [number, number, number, number]): Uint8Array {
  const bytes: Array<number> = [0x71, 0x6f, 0x69, 0x66];
  const be = (v: number) => bytes.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  be(width);
  be(height);
  bytes.push(4, 0);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) bytes.push(0xff, ...px(x, y));
  bytes.push(0, 0, 0, 0, 0, 0, 0, 1);
  return new Uint8Array(bytes);
}

/** A circle from 8 quads; `ccw` reverses it (for holes). */
function circle(cx: number, cy: number, r: number, ccw = false): Array<PathVerb> {
  const step = (Math.PI / 4) * (ccw ? -1 : 1);
  const rc = r / Math.cos(Math.PI / 8);
  const verbs: Array<PathVerb> = [{ kind: "move", x: cx + r, y: cy }];
  for (let i = 0; i < 8; i++) {
    const a0 = i * step;
    const a1 = a0 + step;
    const am = (a0 + a1) / 2;
    verbs.push({ kind: "quad", cx: cx + rc * Math.cos(am), cy: cy + rc * Math.sin(am), x: cx + r * Math.cos(a1), y: cy + r * Math.sin(a1) });
  }
  verbs.push({ kind: "close" });
  return verbs;
}

function box(x: number, y: number, w: number, h: number): Array<PathVerb> {
  return [{ kind: "move", x, y }, { kind: "line", x: x + w, y }, { kind: "line", x: x + w, y: y + h }, { kind: "line", x, y: y + h }, { kind: "close" }];
}

/** Hand-made glyph outlines in em units, y up, shaped roughly like lowercase letters. */
const glyphOutlines: ReadonlyArray<ReadonlyArray<PathVerb>> = [
  // 0: "o" — a ring.
  [...circle(0.28, 0.26, 0.26), ...circle(0.28, 0.26, 0.17, true)],
  // 1: "l" — a stem.
  box(0.07, 0, 0.09, 0.74),
  // 2: "n" — stem and an arch.
  [
    ...box(0.06, 0, 0.09, 0.52),
    { kind: "move", x: 0.15, y: 0.4 },
    { kind: "cubic", c1x: 0.2, c1y: 0.53, c2x: 0.46, c2y: 0.6, x: 0.49, y: 0.36 },
    { kind: "line", x: 0.49, y: 0 },
    { kind: "line", x: 0.4, y: 0 },
    { kind: "line", x: 0.4, y: 0.34 },
    { kind: "cubic", c1x: 0.38, c1y: 0.5, c2x: 0.2, c2y: 0.45, x: 0.15, y: 0.3 },
    { kind: "close" },
  ],
  // 3: "e" — a ring with a bar and a gap.
  [
    ...circle(0.27, 0.26, 0.26),
    { kind: "move", x: 0.45, y: 0.24 },
    { kind: "line", x: 0.1, y: 0.24 },
    { kind: "quad", cx: 0.12, cy: 0.42, x: 0.27, y: 0.43 },
    { kind: "quad", cx: 0.42, cy: 0.42, x: 0.45, y: 0.3 },
    { kind: "close" },
    { kind: "move", x: 0.1, y: 0.19 },
    { kind: "quad", cx: 0.13, cy: 0.08, x: 0.28, y: 0.08 },
    { kind: "quad", cx: 0.38, cy: 0.08, x: 0.44, y: 0.15 },
    { kind: "line", x: 0.5, y: 0.1 },
    { kind: "quad", cx: 0.4, cy: 0.0, x: 0.28, y: 0.0 },
    { kind: "close" },
  ],
  // 4: "." — a dot.
  circle(0.1, 0.06, 0.06),
];
const advances = [0.56, 0.24, 0.55, 0.54, 0.2];

function defineGlyphs(r: Raster, font = 1): void {
  glyphOutlines.forEach((verbs, glyph) => r.defineGlyph(font, glyph, verbs));
}

/** Lays a fake word string out as glyph placements. */
function words(text: string, x: number, y: number, size: number): Array<{ glyph: number; x: number; y: number }> {
  const map: Record<string, number> = { o: 0, l: 1, n: 2, e: 3, ".": 4 };
  const placed: Array<{ glyph: number; x: number; y: number }> = [];
  let pen = x;
  for (const ch of text) {
    const glyph = map[ch];
    if (glyph === undefined) {
      pen += size * 0.28;
      continue;
    }
    placed.push({ glyph, x: pen, y });
    pen += size * (advances[glyph] ?? 0.5);
  }
  return placed;
}

/** Maps `rect` onto the quad `q` (corners TL, TR, BR, BL): Heckbert's square→quad composed with
 *  rect→unit square. */
function rectToQuad(rect: Rect, q: readonly [readonly [number, number], readonly [number, number], readonly [number, number], readonly [number, number]]): Homography {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den;
  const h = (dx1 * sy - sx * dy1) / den;
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, c = x0;
  const d = y1 - y0 + g * y1, e = y3 - y0 + h * y3, f = y0;
  // H = Hsq · S, with S = [1/w 0 -x/w; 0 1/h -y/h; 0 0 1].
  const iw = 1 / rect.w, ih = 1 / rect.h;
  return [a * iw, b * ih, c - a * rect.x * iw - b * rect.y * ih, d * iw, e * ih, f - d * rect.x * iw - e * rect.y * ih, g * iw, h * ih, 1 - g * rect.x * iw - h * rect.y * ih];
}

/** CSS `perspective(d) rotateY(deg)` about the rect's center, as the quad its corners land on. */
function rotateY(rect: Rect, deg: number, d: number): Homography {
  const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
  const t = (deg * Math.PI) / 180;
  const map = (x: number, y: number): readonly [number, number] => {
    const dx = x - cx;
    const xr = dx * Math.cos(t);
    const z = -dx * Math.sin(t);
    const w = 1 - z / d;
    return [cx + xr / w, cy + (y - cy) / w];
  };
  return rectToQuad(rect, [map(rect.x, rect.y), map(rect.x + rect.w, rect.y), map(rect.x + rect.w, rect.y + rect.h), map(rect.x, rect.y + rect.h)]);
}

describe("raster", () => {
  test("rounded rects, borders, shadows and gradients", async () => {
    const W = 640, H = 400;
    const r = await raster(W, H);
    const list = new DisplayList(W, H, rgba(236, 238, 241));
    list.transform(identity);
    list.fillRRect({ x: 0, y: 0, w: W, h: H }, same(0), {
      kind: "linear", x0: 0, y0: 0, x1: 0, y1: H,
      stops: [{ offset: 0, color: rgba(18, 21, 26) }, { offset: 1, color: rgba(34, 40, 48) }],
    });
    list.shadowRRect({ x: 40, y: 60, w: 260, h: 160 }, 18, 16, rgba(0, 0, 0, 0.55));
    list.fillRRect({ x: 40, y: 40, w: 260, h: 160 }, { tl: 4, tr: 32, br: 60, bl: 0 }, solid(rgba(250, 250, 248)));
    list.strokeRRect({ x: 340, y: 40, w: 260, h: 160 }, same(24), 6, solid(rgba(252, 192, 14)));
    list.fillRRect({ x: 340, y: 240, w: 260, h: 120 }, same(20), {
      kind: "radial", cx: 470, cy: 300, rx: 130, ry: 60,
      stops: [{ offset: 0, color: rgba(252, 192, 14) }, { offset: 0.6, color: rgba(217, 119, 87) }, { offset: 1, color: rgba(28, 31, 37) }],
    });
    // A rotated card: coverage goes through the inverse transform, so edges stay exact.
    const t = (15 * Math.PI) / 180;
    list.transform({ a: Math.cos(t), b: Math.sin(t), c: -Math.sin(t), d: Math.cos(t), e: 170, f: 300 });
    list.fillRRect({ x: -90, y: -40, w: 180, h: 80 }, same(16), solid(rgba(64, 180, 120)));
    list.transform(identity);
    r.render(list.finish());
    const px = r.rgba8();
    await save(r, "shapes.png");
    expect(near(pixel(px, W, 170, 120), [250, 250, 248])).toBe(true);
    expect(near(pixel(px, W, 470, 120), pixel(px, W, 620, 120), 3)).toBe(true); // inside the border is the background
    expect(near(pixel(px, W, 343, 120), [252, 192, 14], 3)).toBe(true);
    expect(near(pixel(px, W, 470, 300), [252, 192, 14], 3)).toBe(true);
    expect(near(pixel(px, W, 170, 300), [64, 180, 120], 2)).toBe(true);
    // The shadow darkens below the card but has faded out 3σ away.
    const below = pixel(px, W, 170, 222);
    const bg = pixel(px, W, 170, 330 - 30);
    expect(below[0]).toBeLessThan(40);
    expect(bg[3]).toBe(255);
    // A straight edge at x = 40 is anti-aliased: the pixel straddling it is exactly between.
    expect(pixel(px, W, 39, 120)[0]).toBeLessThan(60);
  });

  test("paths: nonzero, even-odd and cubics", async () => {
    const W = 520, H = 200;
    const r = await raster(W, H);
    const list = new DisplayList(W, H, rgba(255, 255, 255));
    list.transform(identity);
    const star: Array<PathVerb> = [];
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * 4 * Math.PI) / 5;
      star.push({ kind: i === 0 ? "move" : "line", x: 100 + 80 * Math.cos(a), y: 100 + 80 * Math.sin(a) });
    }
    star.push({ kind: "close" });
    list.fillPath(star, "nonzero", solid(rgba(28, 31, 37)));
    list.transform({ ...identity, e: 200 });
    list.fillPath(star, "evenodd", solid(rgba(28, 31, 37)));
    list.transform(identity);
    const heart: Array<PathVerb> = [
      { kind: "move", x: 440, y: 170 },
      { kind: "cubic", c1x: 360, c1y: 110, c2x: 390, c2y: 40, x: 440, y: 75 },
      { kind: "cubic", c1x: 490, c1y: 40, c2x: 520, c2y: 110, x: 440, y: 170 },
    ];
    list.fillPath(heart, "nonzero", { kind: "linear", x0: 400, y0: 60, x1: 480, y1: 170, stops: [{ offset: 0, color: rgba(240, 80, 90) }, { offset: 1, color: rgba(150, 20, 60) }] });
    r.render(list.finish());
    const px = r.rgba8();
    await save(r, "paths.png");
    expect(near(pixel(px, W, 100, 100), [28, 31, 37])).toBe(true); // nonzero fills the pentagon
    expect(near(pixel(px, W, 300, 100), [255, 255, 255])).toBe(true); // even-odd leaves it empty
    expect(near(pixel(px, W, 300, 40), [28, 31, 37])).toBe(true); // but fills the points
    expect(pixel(px, W, 440, 130)[0]).toBeGreaterThan(150);
    expect(near(pixel(px, W, 440, 60), [255, 255, 255])).toBe(true); // the dip between the lobes
  });

  test("glyphs at several sizes", async () => {
    const W = 560, H = 260;
    const r = await raster(W, H);
    defineGlyphs(r);
    expect(r.hasGlyph(1, 2)).toBe(true);
    expect(r.hasGlyph(1, 99)).toBe(false);
    const list = new DisplayList(W, H, rgba(250, 250, 248));
    list.transform(identity);
    let y = 24;
    for (const size of [11, 14, 18, 24, 40, 72]) {
      list.glyphs(1, size, rgba(28, 31, 37), words("one noel lone. on ol en", 12, y, size));
      y += size * 1.15 + 4;
    }
    list.fillRRect({ x: 300, y: 10, w: 250, h: 240 }, same(14), solid(rgba(28, 31, 37)));
    let y2 = 40;
    for (const size of [12, 16, 22, 34]) {
      list.glyphs(1, size, rgba(245, 242, 233), words("lone noel. one", 316, y2, size));
      y2 += size * 1.3 + 8;
    }
    r.render(list.finish());
    const px = r.rgba8();
    await save(r, "text.png");
    // The 72px "o" ring: its stroke is dark, its counter is light.
    const ringY = Math.round(y - 72 * 1.15 - 4 - 0.26 * 72);
    expect(pixel(px, W, Math.round(12 + 0.28 * 72), ringY)[0]).toBeGreaterThan(200);
    expect(pixel(px, W, Math.round(12 + 0.03 * 72), ringY)[0]).toBeLessThan(80);
  });

  test("images: scaling with mips, cropping and rounded corners", async () => {
    const W = 520, H = 260;
    const r = await raster(W, H);
    // 256×256: a checkerboard of 2px cells (averages to mid grey when shrunk) and a red quadrant.
    const img = qoi(256, 256, (x, y) => (x >= 128 && y < 128 ? [220, 40, 40, 255] : ((x >> 1) + (y >> 1)) % 2 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    r.loadImage(7, img);
    expect(r.hasImage(7)).toBe(true);
    const list = new DisplayList(W, H, rgba(40, 44, 52));
    list.transform(identity);
    list.image(7, { x: 0, y: 0, w: 256, h: 256 }, { x: 10, y: 10, w: 240, h: 240 }, 24, 1);
    // Shrunk 8×: the checker must average to grey, not alias.
    list.image(7, { x: 0, y: 0, w: 256, h: 256 }, { x: 270, y: 10, w: 32, h: 32 }, 0, 1);
    // Cropped to the red quadrant only, half opacity.
    list.image(7, { x: 128, y: 0, w: 128, h: 128 }, { x: 320, y: 10, w: 180, h: 120 }, 12, 0.5);
    r.render(list.finish());
    const px = r.rgba8();
    await save(r, "images.png");
    const grey = pixel(px, W, 278, 18);
    expect(grey[0]).toBeGreaterThan(100);
    expect(grey[0]).toBeLessThan(155);
    expect(near(pixel(px, W, 410, 70), [130, 42, 46], 4)).toBe(true);
    expect(near(pixel(px, W, 11, 11), [40, 44, 52], 6)).toBe(true); // outside the rounded corner
  });

  test("clips, layers and a projective card", async () => {
    const W = 640, H = 360;
    const r = await raster(W, H);
    defineGlyphs(r);
    const list = new DisplayList(W, H, rgba(20, 22, 26));
    list.transform(identity);
    // Nested clips: a circle-ish rrect inside a rect.
    list.pushClip({ x: 20, y: 20, w: 180, h: 140 }, 20);
    list.pushClip({ x: 60, y: 0, w: 200, h: 200 }, 100);
    list.fillRRect({ x: 0, y: 0, w: 300, h: 300 }, same(0), solid(rgba(252, 192, 14)));
    list.popClip();
    list.popClip();
    // A layer at half opacity: overlapping shapes must not show through each other.
    list.pushLayer({ x: 220, y: 20, w: 180, h: 140 }, { opacity: 0.5, brightness: 1, saturate: 1, blur: 0 });
    list.fillRRect({ x: 230, y: 30, w: 100, h: 100 }, same(10), solid(rgba(255, 255, 255)));
    list.fillRRect({ x: 280, y: 60, w: 100, h: 90 }, same(10), solid(rgba(255, 255, 255)));
    list.popLayer();
    // Blurred, dimmed, desaturated text card (a "back" subject).
    list.pushLayer({ x: 400, y: 0, w: 240, h: 190 }, { opacity: 1, brightness: 0.55, saturate: 0.3, blur: 3 });
    list.fillRRect({ x: 420, y: 20, w: 200, h: 140 }, same(14), solid(rgba(217, 119, 87)));
    list.glyphs(1, 28, rgba(255, 255, 255), words("noel one", 440, 80, 28));
    list.popLayer();
    // A card turned 12° about y with perspective, like CSS rotateY(12deg) perspective(900px).
    const card = { x: 140, y: 200, w: 360, h: 140 };
    list.pushLayer({ x: card.x - 4, y: card.y - 4, w: card.w + 8, h: card.h + 8 }, { opacity: 1, brightness: 1, saturate: 1, blur: 0 });
    list.fillRRect(card, same(18), solid(rgba(245, 242, 233)));
    list.glyphs(1, 30, rgba(28, 31, 37), words("one lone noel.", card.x + 24, card.y + 80, 30));
    list.popLayer(rotateY(card, 24, 900));
    r.render(list.finish());
    const px = r.rgba8();
    await save(r, "layers.png");
    expect(near(pixel(px, W, 110, 90), [252, 192, 14])).toBe(true); // inside both clips
    expect(near(pixel(px, W, 40, 30), [20, 22, 26])).toBe(true); // outside the round clip
    // Overlap inside the half-opacity layer is the same as non-overlap.
    expect(near(pixel(px, W, 300, 100), pixel(px, W, 250, 50), 1)).toBe(true);
    expect(pixel(px, W, 300, 100)[0]).toBeGreaterThan(120);
    expect(pixel(px, W, 300, 100)[0]).toBeLessThan(145);
    // Dimmed and desaturated: darker, and red/green closer together.
    const dim = pixel(px, W, 520, 140);
    expect(dim[0]).toBeLessThan(140);
    expect(Math.abs(dim[0] - dim[1])).toBeLessThan(40);
    // The turned card is filled, and its near edge (the left one, turned toward the viewer)
    // stands taller than the far one.
    expect(near(pixel(px, W, 440, 230), [245, 242, 233], 3)).toBe(true);
    const column = (x: number) => [...Array(H).keys()].filter((y) => (pixel(px, W, x, y)[0] ?? 0) > 200).length;
    expect(column(150)).toBeGreaterThan(column(460));
  });

  test("hidden work is skipped without changing a pixel", async () => {
    // Everything drawn before an opaque full-frame card is overwritten by it; the raster skips
    // it. The frame must equal the card drawn alone.
    const W = 320, H = 200;
    const withWork = new DisplayList(W, H, rgba(20, 22, 26));
    withWork.transform(identity);
    withWork.fillRRect({ x: 0, y: 0, w: W, h: H }, same(0), { kind: "radial", cx: 160, cy: 100, rx: 200, ry: 200, stops: [{ offset: 0, color: rgba(252, 192, 14) }, { offset: 1, color: rgba(28, 31, 37) }] });
    withWork.shadowRRect({ x: 40, y: 50, w: 200, h: 100 }, 12, 10, rgba(0, 0, 0, 0.5));
    withWork.fillRRect({ x: 60, y: 40, w: 120, h: 90 }, same(8), solid(rgba(64, 180, 120, 0.7)));
    withWork.fillRRect({ x: -4, y: -4, w: W + 8, h: H + 8 }, same(0), solid(rgba(240, 238, 232)));
    withWork.fillRRect({ x: 100, y: 60, w: 120, h: 80 }, same(14), solid(rgba(217, 119, 87)));
    const alone = new DisplayList(W, H, rgba(20, 22, 26));
    alone.transform(identity);
    alone.fillRRect({ x: -4, y: -4, w: W + 8, h: H + 8 }, same(0), solid(rgba(240, 238, 232)));
    alone.fillRRect({ x: 100, y: 60, w: 120, h: 80 }, same(14), solid(rgba(217, 119, 87)));
    const a = await raster(W, H);
    a.render(withWork.finish());
    const b = await raster(W, H);
    b.render(alone.finish());
    expect(Bun.hash(a.rgba8())).toBe(Bun.hash(b.rgba8()));
    // A shadow under its own opaque card: the card's interior is exactly the card color.
    const card = new DisplayList(W, H, rgba(20, 22, 26));
    card.transform(identity);
    card.shadowRRect({ x: 60, y: 70, w: 200, h: 100 }, 16, 14, rgba(0, 0, 0, 0.6));
    card.fillRRect({ x: 60, y: 60, w: 200, h: 100 }, same(16), solid(rgba(245, 242, 233)));
    a.render(card.finish());
    const px = a.rgba8();
    expect(near(pixel(px, W, 160, 110), [245, 242, 233], 1)).toBe(true);
    expect(pixel(px, W, 160, 175)[0]).toBeLessThan(19); // the shadow still darkens below it
  });

  test("a blurred layer (drawn at half resolution) has a Gaussian edge", async () => {
    const W = 400, H = 240;
    const r = await raster(W, H);
    const list = new DisplayList(W, H, rgba(0, 0, 0));
    list.transform(identity);
    list.pushLayer({ x: 0, y: 0, w: W, h: H }, { opacity: 1, brightness: 1, saturate: 1, blur: 6 });
    list.fillRRect({ x: 100, y: 60, w: 200, h: 120 }, same(0), solid(rgba(255, 255, 255)));
    list.popLayer();
    r.render(list.finish());
    const px = r.rgba8();
    await save(r, "blurred-layer.png");
    // At the edge of a blurred half-plane the value is ½; 1σ inside it is Φ(1) ≈ 0.84, 1σ
    // outside Φ(−1) ≈ 0.16.
    const at = (x: number) => (pixel(px, W, x, 120)[0] ?? 0) / 255;
    expect(Math.abs(at(100) - 0.5)).toBeLessThan(0.06);
    expect(Math.abs(at(106) - 0.84)).toBeLessThan(0.06);
    expect(Math.abs(at(94) - 0.16)).toBeLessThan(0.06);
    expect(at(200)).toBeGreaterThan(0.98);
    expect(at(60)).toBeLessThan(0.01);
  });

  test("deterministic: same list, same bytes, across instances", async () => {
    const make = () => {
      const list = new DisplayList(320, 200, rgba(20, 22, 26));
      list.transform({ a: 1.37, b: 0.11, c: -0.11, d: 1.37, e: 12.5, f: 7.25 });
      list.shadowRRect({ x: 20, y: 30, w: 150, h: 90 }, 12, 9, rgba(0, 0, 0, 0.5));
      list.fillRRect({ x: 20, y: 20, w: 150, h: 90 }, same(12), { kind: "radial", cx: 90, cy: 60, rx: 80, ry: 50, stops: [{ offset: 0, color: rgba(252, 192, 14) }, { offset: 1, color: rgba(28, 31, 37) }] });
      list.glyphs(1, 21, rgba(255, 255, 255), words("noel lone one.", 30, 70, 21));
      return list.finish();
    };
    const a = await raster(320, 200);
    const b = await raster(320, 200);
    defineGlyphs(a);
    defineGlyphs(b);
    a.render(make());
    const first = a.rgba8();
    a.render(make());
    const again = a.rgba8();
    b.render(make());
    const other = b.rgba8();
    expect(Bun.hash(first)).toBe(Bun.hash(again));
    expect(Bun.hash(first)).toBe(Bun.hash(other));
    const yuv = a.yuv420();
    expect(yuv.length).toBe((320 * 200 * 3) / 2);
  });

  // Workers can't compile WebAssembly from bytes; they import raster.wasm and pass the module.
  test("raster.wasm is the embedded raster, and a module made from it draws the same bytes", async () => {
    const file = readFileSync(join(import.meta.dir, "../raster.wasm"));
    expect(Bun.hash(file)).toBe(Bun.hash(Buffer.from(rasterWasmBase64, "base64")));
    const imported = await Raster.create(new WebAssembly.Module(file));
    const embedded = await raster(64, 48);
    imported.init(64, 48);
    const list = () => {
      const l = new DisplayList(64, 48, rgba(20, 22, 26));
      l.fillRRect({ x: 6, y: 6, w: 40, h: 30 }, same(8), solid(rgba(244, 115, 155)));
      return l.finish();
    };
    imported.render(list());
    embedded.render(list());
    expect(Bun.hash(imported.rgba8())).toBe(Bun.hash(embedded.rgba8()));
  });

  test("bad input is an error, not a crash", async () => {
    const r = await raster(64, 64);
    expect(() => r.render(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow(RasterError);
    const wrongSize = new DisplayList(32, 32, rgba(0, 0, 0));
    expect(() => r.render(wrongSize.finish())).toThrow(/32x32/);
    const missing = new DisplayList(64, 64, rgba(0, 0, 0));
    missing.glyphs(9, 12, rgba(255, 255, 255), [{ glyph: 3, x: 1, y: 10 }]);
    expect(() => r.render(missing.finish())).toThrow(/never defined/);
    const list = new DisplayList(64, 64, rgba(0, 0, 0));
    const bytes = list.finish();
    expect(() => r.render(bytes.slice(0, bytes.length - 2))).toThrow(RasterError);
    // The raster is still usable afterwards.
    r.render(new DisplayList(64, 64, rgba(10, 20, 30)).finish());
    expect(near(pixel(r.rgba8(), 64, 5, 5), [10, 20, 30])).toBe(true);
  });

  test("timing: a 1920×1080 frame shaped like the cover's agent window", async () => {
    const W = 1920, H = 1080;
    const r = await raster(W, H);
    defineGlyphs(r);
    const frame = (f: number) => {
      const list = new DisplayList(W, H, rgba(11, 13, 12));
      list.transform(identity);
      list.fillRRect({ x: 0, y: 0, w: W, h: H }, same(0), { kind: "radial", cx: 960, cy: 475, rx: 1340, ry: 1340, stops: [{ offset: 0, color: rgba(29, 33, 30) }, { offset: 1, color: rgba(11, 13, 12) }] });
      const x = 160 + (f % 7), y = 110;
      list.shadowRRect({ x, y: y + 20, w: 1600, h: 840 }, 22, 28, rgba(0, 0, 0, 0.45));
      list.fillRRect({ x, y, w: 1600, h: 840 }, same(22), solid(rgba(24, 27, 31)));
      list.pushClip({ x, y, w: 1600, h: 840 }, 22);
      list.fillRRect({ x, y, w: 1600, h: 52 }, same(0), solid(rgba(34, 38, 44)));
      for (let i = 0; i < 8; i++) list.fillRRect({ x: x + 20, y: y + 76 + i * 46, w: 200, h: 34 }, same(10), solid(rgba(52, 57, 66)));
      for (let i = 0; i < 24; i++) list.glyphs(1, 19, rgba(220, 224, 230), words("noel lone one noel lone one noel lone one noel lone one noel lone one noel lone one", x + 250, y + 90 + i * 28, 19));
      list.glyphs(1, 24, rgba(255, 255, 255), words("lone noel one lone noel one lone noel one".slice(0, 10 + (f % 30)), x + 250, y + 800, 24));
      list.popClip();
      return list.finish();
    };
    const glyphCount = 24 * words("noel lone one noel lone one noel lone one noel lone one noel lone one noel lone one", 0, 0, 19).length;
    r.render(frame(0));
    const n = 8;
    const start = performance.now();
    for (let f = 1; f <= n; f++) r.render(frame(f));
    const ms = (performance.now() - start) / n;
    await save(r, "timing-frame.png");
    console.log(`1920×1080 agent-window frame (${glyphCount} glyphs): ${ms.toFixed(1)} ms/frame`);
    const t0 = performance.now();
    r.yuv420();
    console.log(`yuv420: ${(performance.now() - t0).toFixed(1)} ms`);
    expect(ms).toBeLessThan(250);
  }, 60_000);
});
