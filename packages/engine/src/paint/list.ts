// Writes the display list: the flat, little-endian buffer of draw ops that the Rust raster
// executes. The format is specified in docs/display-list.md; the opcode numbers here must match
// crates/raster/src/list.rs.
import type { BlendMode } from "@tongue-core/film/model";
import type { PathVerb } from "../text/font-types.ts";

export const MAGIC = 0x4c444c52;
export const VERSION = 2;

export const OP_END = 0;
export const OP_TRANSFORM = 1;
export const OP_FILL_RRECT = 2;
export const OP_STROKE_RRECT = 3;
export const OP_SHADOW_RRECT = 4;
export const OP_FILL_PATH = 5;
export const OP_GLYPHS = 6;
export const OP_IMAGE = 7;
export const OP_PUSH_CLIP = 8;
export const OP_POP_CLIP = 9;
export const OP_PUSH_LAYER = 10;
export const OP_POP_LAYER = 11;
export const OP_POP_MASK = 12;

const VERB_MOVE = 0;
const VERB_LINE = 1;
const VERB_QUAD = 2;
const VERB_CUBIC = 3;
const VERB_CLOSE = 4;

const PAINT_SOLID = 0;
const PAINT_LINEAR = 1;
const PAINT_RADIAL = 2;
const PAINT_NOISE = 3;

/** Premultiplied color, each channel 0..1. */
export interface Rgba { readonly r: number; readonly g: number; readonly b: number; readonly a: number }
export interface Stop { readonly offset: number; readonly color: Rgba }
export type Paint =
  | { readonly kind: "solid"; readonly color: Rgba }
  | { readonly kind: "linear"; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number; readonly stops: ReadonlyArray<Stop> }
  | { readonly kind: "radial"; readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number; readonly stops: ReadonlyArray<Stop> }
  /** A color through noise. Solid: where the noise is below `threshold`, feathered by `soft`. Band:
   *  only near the threshold, within `soft`. */
  | { readonly kind: "noise"; readonly ridged: boolean; readonly band: boolean; readonly size: number; readonly threshold: number; readonly soft: number; readonly color: Rgba };
/** `x' = a·x + c·y + e`, `y' = b·x + d·y + f`. */
export interface Affine { readonly a: number; readonly b: number; readonly c: number; readonly d: number; readonly e: number; readonly f: number }
export interface Rect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export interface Radii { readonly tl: number; readonly tr: number; readonly br: number; readonly bl: number }
/** Row-major 3×3 projective map. */
export type Homography = readonly [number, number, number, number, number, number, number, number, number];
/** How a layer lands on its parent. "plus" adds, for averaging samples; it isn't an author's mode. */
export type LayerBlend = BlendMode | "plus";
const BLENDS: Readonly<Record<LayerBlend, number>> = { normal: 0, multiply: 1, screen: 2, overlay: 3, "soft-light": 4, "color-dodge": 5, plus: 6 };
export interface LayerEffects {
  readonly opacity: number;
  readonly brightness: number;
  readonly saturate: number;
  readonly blur: number;
  /** Default 1. */
  readonly contrast?: number;
  /** A hue rotation, as the cosine and sine of its angle (the raster has no trigonometry of its own). Default none. */
  readonly hue?: { readonly cos: number; readonly sin: number };
  /** Default "normal". */
  readonly blend?: LayerBlend;
}
export interface PlacedGlyph { readonly glyph: number; readonly x: number; readonly y: number }

/** A growable little-endian word buffer. Rejects non-finite numbers early, where the mistake is
 *  easy to trace, instead of letting the raster refuse the whole list. */
class Words {
  private buffer = new ArrayBuffer(1 << 16);
  private view = new DataView(this.buffer);
  length = 0;

  private reserve(bytes: number): void {
    if (this.length + bytes <= this.buffer.byteLength) return;
    let size = this.buffer.byteLength * 2;
    while (size < this.length + bytes) size *= 2;
    const next = new ArrayBuffer(size);
    new Uint8Array(next).set(new Uint8Array(this.buffer, 0, this.length));
    this.buffer = next;
    this.view = new DataView(next);
  }

  u32(v: number): void {
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new RangeError(`display list: ${v} is not a u32`);
    this.reserve(4);
    this.view.setUint32(this.length, v, true);
    this.length += 4;
  }

  f32(v: number): void {
    if (!Number.isFinite(v)) throw new RangeError(`display list: non-finite number ${v}`);
    this.reserve(4);
    this.view.setFloat32(this.length, v, true);
    this.length += 4;
  }

  bytes(): Uint8Array {
    return new Uint8Array(this.buffer, 0, this.length).slice();
  }
}

function writeColor(w: Words, c: Rgba): void {
  w.f32(c.r);
  w.f32(c.g);
  w.f32(c.b);
  w.f32(c.a);
}

function writePaint(w: Words, p: Paint): void {
  switch (p.kind) {
    case "solid":
      w.u32(PAINT_SOLID);
      writeColor(w, p.color);
      return;
    case "linear":
      w.u32(PAINT_LINEAR);
      for (const v of [p.x0, p.y0, p.x1, p.y1]) w.f32(v);
      writeStops(w, p.stops);
      return;
    case "radial":
      w.u32(PAINT_RADIAL);
      for (const v of [p.cx, p.cy, p.rx, p.ry]) w.f32(v);
      writeStops(w, p.stops);
      return;
    case "noise":
      w.u32(PAINT_NOISE);
      w.u32(p.ridged ? 1 : 0);
      w.u32(p.band ? 1 : 0);
      for (const v of [p.size, p.threshold, p.soft]) w.f32(v);
      writeColor(w, p.color);
      return;
  }
}

function writeStops(w: Words, stops: ReadonlyArray<Stop>): void {
  if (stops.length < 2 || stops.length > 16) throw new RangeError(`display list: a gradient needs 2 to 16 stops, got ${stops.length}`);
  w.u32(stops.length);
  for (const s of stops) {
    w.f32(s.offset);
    writeColor(w, s.color);
  }
}

function writeVerbs(w: Words, verbs: ReadonlyArray<PathVerb>): void {
  w.u32(verbs.length);
  for (const v of verbs) {
    switch (v.kind) {
      case "move":
        w.u32(VERB_MOVE);
        w.f32(v.x);
        w.f32(v.y);
        break;
      case "line":
        w.u32(VERB_LINE);
        w.f32(v.x);
        w.f32(v.y);
        break;
      case "quad":
        w.u32(VERB_QUAD);
        for (const n of [v.cx, v.cy, v.x, v.y]) w.f32(n);
        break;
      case "cubic":
        w.u32(VERB_CUBIC);
        for (const n of [v.c1x, v.c1y, v.c2x, v.c2y, v.x, v.y]) w.f32(n);
        break;
      case "close":
        w.u32(VERB_CLOSE);
        break;
    }
  }
}

/** Path verbs in the list's encoding (`u32 count` + verbs), as `define_glyph` expects. */
export function encodeVerbs(verbs: ReadonlyArray<PathVerb>): Uint8Array {
  const w = new Words();
  writeVerbs(w, verbs);
  return w.bytes();
}

export class DisplayList {
  private readonly w = new Words();
  private spent = false;
  private layers = 0;
  private clips: Array<number> = [0];

  constructor(readonly width: number, readonly height: number, clear: Rgba) {
    this.w.u32(MAGIC);
    this.w.u32(VERSION);
    this.w.u32(width);
    this.w.u32(height);
    writeColor(this.w, clear);
  }

  private op(code: number): Words {
    if (this.spent) throw new Error("display list: already finished");
    this.w.u32(code);
    return this.w;
  }

  transform(m: Affine): void {
    const w = this.op(OP_TRANSFORM);
    for (const v of [m.a, m.b, m.c, m.d, m.e, m.f]) w.f32(v);
  }

  fillRRect(rect: Rect, radii: Radii, paint: Paint): void {
    const w = this.op(OP_FILL_RRECT);
    for (const v of [rect.x, rect.y, rect.w, rect.h, radii.tl, radii.tr, radii.br, radii.bl]) w.f32(v);
    writePaint(w, paint);
  }

  strokeRRect(rect: Rect, radii: Radii, width: number, paint: Paint): void {
    const w = this.op(OP_STROKE_RRECT);
    for (const v of [rect.x, rect.y, rect.w, rect.h, radii.tl, radii.tr, radii.br, radii.bl, width]) w.f32(v);
    writePaint(w, paint);
  }

  shadowRRect(rect: Rect, radius: number, sigma: number, color: Rgba): void {
    const w = this.op(OP_SHADOW_RRECT);
    for (const v of [rect.x, rect.y, rect.w, rect.h, radius, sigma]) w.f32(v);
    writeColor(w, color);
  }

  fillPath(verbs: ReadonlyArray<PathVerb>, rule: "nonzero" | "evenodd", paint: Paint): void {
    const w = this.op(OP_FILL_PATH);
    w.u32(rule === "evenodd" ? 1 : 0);
    writePaint(w, paint);
    writeVerbs(w, verbs);
  }

  glyphs(font: number, size: number, color: Rgba, glyphs: ReadonlyArray<PlacedGlyph>): void {
    const w = this.op(OP_GLYPHS);
    w.u32(font);
    w.f32(size);
    writeColor(w, color);
    w.u32(glyphs.length);
    for (const g of glyphs) {
      w.u32(g.glyph);
      w.f32(g.x);
      w.f32(g.y);
    }
  }

  image(image: number, src: Rect, dst: Rect, radius: number, opacity: number): void {
    const w = this.op(OP_IMAGE);
    w.u32(image);
    for (const v of [src.x, src.y, src.w, src.h, dst.x, dst.y, dst.w, dst.h, radius, opacity]) w.f32(v);
  }

  pushClip(rect: Rect, radius: number): void {
    const w = this.op(OP_PUSH_CLIP);
    for (const v of [rect.x, rect.y, rect.w, rect.h, radius]) w.f32(v);
    this.clips[this.clips.length - 1] = (this.clips.at(-1) ?? 0) + 1;
  }

  popClip(): void {
    const open = this.clips.at(-1) ?? 0;
    if (open <= 0) throw new Error("display list: popClip without pushClip in this layer");
    this.op(OP_POP_CLIP);
    this.clips[this.clips.length - 1] = open - 1;
  }

  pushLayer(bounds: Rect, effects: LayerEffects): void {
    const w = this.op(OP_PUSH_LAYER);
    for (const v of [bounds.x, bounds.y, bounds.w, bounds.h, effects.opacity, effects.brightness, effects.saturate, effects.blur, effects.contrast ?? 1, effects.hue?.cos ?? 1, effects.hue?.sin ?? 0]) w.f32(v);
    w.u32(BLENDS[effects.blend ?? "normal"]);
    this.layers += 1;
    this.clips.push(0);
  }

  /** Composites the innermost layer: in place, or through `projective` (from where its pixels
   *  were drawn to where they land). */
  popLayer(projective?: Homography): void {
    if (this.layers <= 0) throw new Error("display list: popLayer without pushLayer");
    if ((this.clips.at(-1) ?? 0) > 0) throw new Error("display list: popLayer with clips still pushed inside the layer");
    const w = this.op(OP_POP_LAYER);
    if (projective === undefined) w.u32(0);
    else {
      w.u32(1);
      for (const v of projective) w.f32(v);
    }
    this.layers -= 1;
    this.clips.pop();
  }

  /** Pops the innermost layer as a mask: instead of drawing onto its parent, it multiplies the
   *  parent's pixels by its alpha (or, inverted, by one minus its alpha). The parent stays open. */
  popMask(invert: boolean): void {
    if (this.layers < 2) throw new Error("display list: popMask needs a mask layer and a layer to mask");
    if ((this.clips.at(-1) ?? 0) > 0) throw new Error("display list: popMask with clips still pushed inside the layer");
    const w = this.op(OP_POP_MASK);
    w.u32(invert ? 1 : 0);
    this.layers -= 1;
    this.clips.pop();
  }

  /** Appends END and returns the bytes. The writer is spent afterwards. */
  finish(): Uint8Array {
    if (this.layers !== 0) throw new Error(`display list: ${this.layers} layer(s) still open`);
    if ((this.clips.at(-1) ?? 0) !== 0) throw new Error("display list: clips still pushed");
    this.op(OP_END);
    this.spent = true;
    return this.w.bytes();
  }
}
