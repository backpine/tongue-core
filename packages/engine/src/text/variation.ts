// Variable-font support: axes (fvar), axis remapping (avar), glyph point deltas (gvar, with
// IUP inference) and item variation stores (HVAR, GDEF). An instance is a point in the font's
// design space; these turn that point into concrete outlines and metrics.
import type { VariationAxis } from "./font-types.ts";
import { Bin, Cursor, FontError } from "./sfnt.ts";

/** Normalized coordinates (-1..1 per axis, in fvar axis order), rounded to 2.14 like every
 *  shaper does, so instances land on the exact same deltas as FreeType and HarfBuzz. */
export type Coords = ReadonlyArray<number>;

const toF2dot14 = (v: number): number => Math.round(v * 16384) / 16384;

export function readFvar(fvar: Bin): ReadonlyArray<VariationAxis> {
  const axesAt = fvar.u16(4);
  const count = fvar.u16(8);
  const size = fvar.u16(10);
  const axes: Array<VariationAxis> = [];
  for (let i = 0; i < count; i++) {
    const at = axesAt + i * size;
    axes.push({ tag: fvar.tag(at), min: fvar.fixed(at + 4), defaultValue: fvar.fixed(at + 8), max: fvar.fixed(at + 12) });
  }
  return axes;
}

type SegmentMap = ReadonlyArray<{ readonly from: number; readonly to: number }>;

export function readAvar(avar: Bin, axisCount: number): ReadonlyArray<SegmentMap> {
  const maps: Array<SegmentMap> = [];
  const c = new Cursor(avar, 8);
  const count = Math.min(axisCount, avar.u16(6));
  for (let i = 0; i < count; i++) {
    const pairs = c.u16();
    const map: Array<{ from: number; to: number }> = [];
    for (let j = 0; j < pairs; j++) map.push({ from: c.f2dot14(), to: c.f2dot14() });
    maps.push(map);
  }
  return maps;
}

function applySegments(map: SegmentMap | undefined, v: number): number {
  if (!map || map.length < 2) return v;
  for (let i = 1; i < map.length; i++) {
    const a = map[i - 1];
    const b = map[i];
    if (!a || !b) break;
    if (v <= b.from) {
      if (b.from === a.from) return b.to;
      return a.to + ((v - a.from) * (b.to - a.to)) / (b.from - a.from);
    }
  }
  return map[map.length - 1]?.to ?? v;
}

/** User-space axis values (already clamped) → normalized coordinates, through avar. */
export function normalize(axes: ReadonlyArray<VariationAxis>, avar: ReadonlyArray<SegmentMap>, values: ReadonlyArray<number>): Coords {
  return axes.map((axis, i) => {
    const v = values[i] ?? axis.defaultValue;
    let n = 0;
    if (v < axis.defaultValue && axis.defaultValue > axis.min) n = (v - axis.defaultValue) / (axis.defaultValue - axis.min);
    else if (v > axis.defaultValue && axis.max > axis.defaultValue) n = (v - axis.defaultValue) / (axis.max - axis.defaultValue);
    return toF2dot14(applySegments(avar[i], toF2dot14(n)));
  });
}

/** How much one region (per-axis start/peak/end) applies at these coordinates. Axes whose
 *  region is invalid or has a zero peak don't constrain it, per the OpenType spec. */
function regionScalar(coords: Coords, peak: ReadonlyArray<number>, start: ReadonlyArray<number> | null, end: ReadonlyArray<number> | null): number {
  let scalar = 1;
  for (let i = 0; i < peak.length; i++) {
    const p = peak[i] ?? 0;
    if (p === 0) continue;
    const v = coords[i] ?? 0;
    if (v === p) continue;
    let s = Math.min(0, p);
    let e = Math.max(0, p);
    if (start && end) {
      s = start[i] ?? 0;
      e = end[i] ?? 0;
      if (s > p || p > e || (s < 0 && e > 0)) continue;
    }
    if (v <= s || v >= e) return 0;
    scalar *= v < p ? (v - s) / (p - s) : (e - v) / (e - p);
  }
  return scalar;
}

// --- gvar -------------------------------------------------------------------------------------

/** A glyph's points before variation: contour points followed by the 4 phantom points
 *  (for composite glyphs, one point per component offset, then the phantoms). */
export interface PointSet {
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  /** Last point index of each contour; empty for composite glyphs (no IUP inference there). */
  readonly ends: ReadonlyArray<number>;
}

export interface Deltas {
  readonly dx: Float64Array;
  readonly dy: Float64Array;
}

/** Packed point numbers: `null` means "all points". */
function readPoints(c: Cursor): ReadonlyArray<number> | null {
  const first = c.u8();
  if (first === 0) return null;
  const count = first & 0x80 ? ((first & 0x7f) << 8) | c.u8() : first;
  const points: Array<number> = [];
  let last = 0;
  while (points.length < count) {
    const control = c.u8();
    const run = (control & 0x7f) + 1;
    const words = (control & 0x80) !== 0;
    for (let i = 0; i < run && points.length < count; i++) {
      last += words ? c.u16() : c.u8();
      points.push(last);
    }
  }
  return points;
}

function readDeltas(c: Cursor, count: number): Int32Array {
  const out = new Int32Array(count);
  let i = 0;
  while (i < count) {
    const control = c.u8();
    const run = (control & 0x3f) + 1;
    for (let k = 0; k < run && i < count; k++, i++) {
      out[i] = control & 0x80 ? 0 : control & 0x40 ? c.i16() : c.i8();
    }
  }
  return out;
}

/** Infers deltas for the points a tuple doesn't mention, contour by contour (IUP): between two
 *  touched points, untouched ones are interpolated by their original position; outside the
 *  touched span they take the nearer touched point's delta. */
function inferUntouched(orig: Float64Array, delta: Float64Array, touched: Uint8Array, ends: ReadonlyArray<number>): void {
  let start = 0;
  for (const end of ends) {
    const touchedHere: Array<number> = [];
    for (let i = start; i <= end; i++) if (touched[i]) touchedHere.push(i);
    if (touchedHere.length > 0 && touchedHere.length < end - start + 1) {
      if (touchedHere.length === 1) {
        const only = touchedHere[0] ?? start;
        const d = delta[only] ?? 0;
        for (let i = start; i <= end; i++) if (!touched[i]) delta[i] = d;
      } else {
        for (let t = 0; t < touchedHere.length; t++) {
          const a = touchedHere[t] ?? start;
          const b = touchedHere[(t + 1) % touchedHere.length] ?? start;
          // Walk the untouched points strictly between a and b (wrapping around the contour).
          let i = a === end ? start : a + 1;
          while (i !== b) {
            delta[i] = interpolate(orig[i] ?? 0, orig[a] ?? 0, orig[b] ?? 0, delta[a] ?? 0, delta[b] ?? 0);
            i = i === end ? start : i + 1;
          }
        }
      }
    }
    start = end + 1;
  }
}

function interpolate(v: number, a: number, b: number, da: number, db: number): number {
  if (a === b) return da === db ? da : 0;
  const [lo, hi, dlo, dhi] = a < b ? [a, b, da, db] : [b, a, db, da];
  if (v <= lo) return dlo;
  if (v >= hi) return dhi;
  return dlo + ((v - lo) / (hi - lo)) * (dhi - dlo);
}

export class Gvar {
  private readonly axisCount: number;
  private readonly sharedTuples: ReadonlyArray<ReadonlyArray<number>>;
  private readonly glyphCount: number;
  private readonly longOffsets: boolean;
  private readonly dataAt: number;

  constructor(private readonly gvar: Bin) {
    this.axisCount = gvar.u16(4);
    const sharedCount = gvar.u16(6);
    const sharedAt = gvar.u32(8);
    this.glyphCount = gvar.u16(12);
    this.longOffsets = (gvar.u16(14) & 1) !== 0;
    this.dataAt = gvar.u32(16);
    const shared: Array<ReadonlyArray<number>> = [];
    for (let i = 0; i < sharedCount; i++) {
      const tuple: Array<number> = [];
      for (let a = 0; a < this.axisCount; a++) tuple.push(gvar.f2dot14(sharedAt + (i * this.axisCount + a) * 2));
      shared.push(tuple);
    }
    this.sharedTuples = shared;
  }

  private range(glyph: number): readonly [number, number] {
    if (glyph >= this.glyphCount) return [0, 0];
    if (this.longOffsets) return [this.gvar.u32(20 + glyph * 4), this.gvar.u32(24 + glyph * 4)];
    return [this.gvar.u16(20 + glyph * 2) * 2, this.gvar.u16(22 + glyph * 2) * 2];
  }

  /** The summed, scaled deltas for every point of a glyph at `coords`; null when nothing varies. */
  deltas(glyph: number, coords: Coords, points: PointSet): Deltas | null {
    const [from, to] = this.range(glyph);
    if (to <= from || coords.every((v) => v === 0)) return null;
    const data = this.gvar.sub(this.dataAt + from, to - from);
    const head = data.u16(0);
    const tupleCount = head & 0x0fff;
    const serial = new Cursor(data, data.u16(2));
    const shared = head & 0x8000 ? readPoints(serial) : null;
    const n = points.xs.length;
    const dx = new Float64Array(n);
    const dy = new Float64Array(n);
    let any = false;
    let header = 4;
    for (let t = 0; t < tupleCount; t++) {
      const size = data.u16(header);
      const index = data.u16(header + 2);
      header += 4;
      let peak: ReadonlyArray<number>;
      if (index & 0x8000) {
        const own: Array<number> = [];
        for (let a = 0; a < this.axisCount; a++) own.push(data.f2dot14(header + a * 2));
        header += this.axisCount * 2;
        peak = own;
      } else {
        const sharedPeak = this.sharedTuples[index & 0x0fff];
        if (!sharedPeak) throw new FontError(`gvar glyph ${glyph}: shared tuple ${index & 0x0fff} is missing`);
        peak = sharedPeak;
      }
      let start: ReadonlyArray<number> | null = null;
      let end: ReadonlyArray<number> | null = null;
      if (index & 0x4000) {
        const s: Array<number> = [];
        const e: Array<number> = [];
        for (let a = 0; a < this.axisCount; a++) s.push(data.f2dot14(header + a * 2));
        header += this.axisCount * 2;
        for (let a = 0; a < this.axisCount; a++) e.push(data.f2dot14(header + a * 2));
        header += this.axisCount * 2;
        start = s;
        end = e;
      }
      const tupleAt = serial.pos;
      serial.pos += size;
      const scalar = regionScalar(coords, peak, start, end);
      if (scalar === 0) continue;
      const c = new Cursor(data, tupleAt);
      const listed = index & 0x2000 ? readPoints(c) : shared;
      const count = listed ? listed.length : n;
      const xs = readDeltas(c, count);
      const ys = readDeltas(c, count);
      any = true;
      if (!listed) {
        for (let i = 0; i < n; i++) {
          dx[i] = (dx[i] ?? 0) + scalar * (xs[i] ?? 0);
          dy[i] = (dy[i] ?? 0) + scalar * (ys[i] ?? 0);
        }
        continue;
      }
      // Some points listed: this tuple's deltas for the rest are inferred (simple glyphs only).
      const tx = new Float64Array(n);
      const ty = new Float64Array(n);
      const touched = new Uint8Array(n);
      for (let k = 0; k < listed.length; k++) {
        const p = listed[k] ?? 0;
        if (p >= n) continue;
        tx[p] = xs[k] ?? 0;
        ty[p] = ys[k] ?? 0;
        touched[p] = 1;
      }
      if (points.ends.length > 0) {
        inferUntouched(points.xs, tx, touched, points.ends);
        inferUntouched(points.ys, ty, touched, points.ends);
      }
      for (let i = 0; i < n; i++) {
        dx[i] = (dx[i] ?? 0) + scalar * (tx[i] ?? 0);
        dy[i] = (dy[i] ?? 0) + scalar * (ty[i] ?? 0);
      }
    }
    return any ? { dx, dy } : null;
  }
}

// --- item variation stores (HVAR, GDEF) -------------------------------------------------------

export class ItemVariationStore {
  private readonly regions: ReadonlyArray<{ readonly start: ReadonlyArray<number>; readonly peak: ReadonlyArray<number>; readonly end: ReadonlyArray<number> }>;
  private readonly dataOffsets: ReadonlyArray<number>;

  constructor(private readonly store: Bin) {
    if (store.u16(0) !== 1) throw new FontError(`unknown item variation store format ${store.u16(0)}`);
    const regionsAt = store.u32(2);
    const dataCount = store.u16(6);
    const offsets: Array<number> = [];
    for (let i = 0; i < dataCount; i++) offsets.push(store.u32(8 + i * 4));
    this.dataOffsets = offsets;
    const axisCount = store.u16(regionsAt);
    const regionCount = store.u16(regionsAt + 2);
    const regions: Array<{ start: Array<number>; peak: Array<number>; end: Array<number> }> = [];
    for (let r = 0; r < regionCount; r++) {
      const region = { start: new Array<number>(), peak: new Array<number>(), end: new Array<number>() };
      for (let a = 0; a < axisCount; a++) {
        const at = regionsAt + 4 + (r * axisCount + a) * 6;
        region.start.push(store.f2dot14(at));
        region.peak.push(store.f2dot14(at + 2));
        region.end.push(store.f2dot14(at + 4));
      }
      regions.push(region);
    }
    this.regions = regions;
  }

  /** Scalars for every region at these coordinates; compute once per instance. */
  scalars(coords: Coords): Float64Array {
    return Float64Array.from(this.regions, (r) => regionScalar(coords, r.peak, r.start, r.end));
  }

  delta(outer: number, inner: number, scalars: Float64Array): number {
    const at = this.dataOffsets[outer];
    if (at === undefined || at === 0) return 0;
    const items = this.store.u16(at);
    if (inner >= items) return 0;
    const wordInfo = this.store.u16(at + 2);
    const long = (wordInfo & 0x8000) !== 0;
    const words = wordInfo & 0x7fff;
    const regionCount = this.store.u16(at + 4);
    const rowSize = long ? words * 4 + (regionCount - words) * 2 : words * 2 + (regionCount - words);
    let p = at + 6 + regionCount * 2 + inner * rowSize;
    let sum = 0;
    for (let j = 0; j < regionCount; j++) {
      const region = this.store.u16(at + 6 + j * 2);
      let d: number;
      if (j < words) { d = long ? this.store.i32(p) : this.store.i16(p); p += long ? 4 : 2; }
      else { d = long ? this.store.i16(p) : this.store.i8(p); p += long ? 2 : 1; }
      sum += (scalars[region] ?? 0) * d;
    }
    return sum;
  }
}

/** DeltaSetIndexMap: glyph → (outer, inner) into an item variation store. */
function mapIndex(map: Bin, index: number): readonly [number, number] {
  const format = map.u8(0);
  const entryFormat = map.u8(1);
  const count = format === 0 ? map.u16(2) : map.u32(2);
  const dataAt = format === 0 ? 4 : 6;
  if (count === 0) return [0, index];
  const size = ((entryFormat >> 4) & 3) + 1;
  const innerBits = (entryFormat & 0x0f) + 1;
  const at = dataAt + Math.min(index, count - 1) * size;
  let entry = 0;
  for (let b = 0; b < size; b++) entry = entry * 256 + map.u8(at + b);
  return [Math.floor(entry / 2 ** innerBits), entry % 2 ** innerBits];
}

export class Hvar {
  readonly store: ItemVariationStore;
  private readonly advanceMap: Bin | null;

  constructor(hvar: Bin) {
    this.store = new ItemVariationStore(hvar.sub(hvar.u32(4)));
    const mapAt = hvar.u32(8);
    this.advanceMap = mapAt === 0 ? null : hvar.sub(mapAt);
  }

  advanceDelta(glyph: number, scalars: Float64Array): number {
    const [outer, inner] = this.advanceMap ? mapIndex(this.advanceMap, glyph) : [0, glyph];
    return this.store.delta(outer, inner, scalars);
  }
}
