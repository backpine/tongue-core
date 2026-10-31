// TrueType font reader: everything the shaper and rasterizer need from a glyf-outline font,
// at any point in its design space. Parsing is lazy and cached: a font is opened once, each
// instance (axis settings) is created once, and each glyph's outline is built once per instance.
import type { FontFile, FontInstance, FontMetrics, PathVerb, VariationAxis } from "./font-types.ts";
import { Bin, FontError, readTables } from "./sfnt.ts";
import { Gvar, Hvar, ItemVariationStore, normalize, readAvar, readFvar, type Coords, type PointSet } from "./variation.ts";

export interface TrueTypeFont extends FontFile {
  readonly glyphCount: number;
  readonly unitsPerEm: number;
}

/** Glyph points in font units: contour points with on-curve flags and contour end indices. */
interface Points {
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  readonly on: Uint8Array;
  readonly ends: ReadonlyArray<number>;
}

interface Component {
  readonly glyph: number;
  readonly dx: number;
  readonly dy: number;
  /** False when the arguments are point indices to match (we place those at offset 0). */
  readonly offsets: boolean;
  readonly scaledOffset: boolean;
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
}

type RawGlyph =
  | { readonly kind: "empty" }
  | { readonly kind: "simple"; readonly points: Points }
  | { readonly kind: "composite"; readonly components: ReadonlyArray<Component> };

type PairRule = (left: number, right: number, scalars: Float64Array | null) => number | null;

const empty: RawGlyph = { kind: "empty" };
const maxDepth = 8;

/** Each parsed file's own number. Two files of one family (an upright and an italic) share a name
 *  and axis values, so that can't tell their instances apart: their glyph ids mean different shapes. */
let filesParsed = 0;

export function parseFont(bytes: Uint8Array): TrueTypeFont {
  const file = ++filesParsed;
  const records = readTables(bytes);
  const table = (tag: string): Bin | null => {
    const r = records.get(tag);
    return r ? new Bin(bytes, r.offset, r.length) : null;
  };
  const need = (tag: string): Bin => {
    const t = table(tag);
    if (!t) throw new FontError(`font has no '${tag}' table`);
    return t;
  };

  const head = need("head");
  const hhea = need("hhea");
  const maxp = need("maxp");
  const hmtx = need("hmtx");
  const loca = need("loca");
  const glyf = need("glyf");
  const unitsPerEm = head.u16(18);
  const longLoca = head.i16(50) === 1;
  const glyphCount = maxp.u16(4);
  const hMetrics = hhea.u16(34);
  if (hMetrics === 0) throw new FontError("hhea declares no horizontal metrics");

  const familyName = readFamilyName(table("name"));
  const cmap = readCmap(need("cmap"));
  const fvar = table("fvar");
  const axes: ReadonlyArray<VariationAxis> = fvar ? readFvar(fvar) : [];
  const avarTable = table("avar");
  const avar = avarTable ? readAvar(avarTable, axes.length) : [];
  const gvarTable = table("gvar");
  const gvar = gvarTable && axes.length > 0 ? new Gvar(gvarTable) : null;
  const hvarTable = table("HVAR");
  const hvar = hvarTable && axes.length > 0 ? new Hvar(hvarTable) : null;
  const gdefStore = readGdefStore(table("GDEF"));
  const gpos = table("GPOS");
  const gposRules = gpos ? readGposKerning(gpos, gdefStore) : [];
  const kernTable = gposRules.length === 0 ? readKernTable(table("kern")) : null;

  const baseAdvance = (glyph: number): number => hmtx.u16(Math.min(glyph, hMetrics - 1) * 4);

  const raws = new Map<number, RawGlyph>();
  const raw = (glyph: number): RawGlyph => {
    const cached = raws.get(glyph);
    if (cached) return cached;
    const parsed = readGlyph(glyf, loca, longLoca, glyph, glyphCount);
    raws.set(glyph, parsed);
    return parsed;
  };

  const os2 = table("OS/2");
  const metricsFor = (outlineOf: (glyph: number) => ReadonlyArray<PathVerb>): FontMetrics => {
    const hasHeights = os2 !== null && os2.u16(0) >= 2 && os2.length >= 90;
    const top = (char: string): number => maxY(outlineOf(cmap(char.codePointAt(0) ?? 0)));
    return {
      unitsPerEm,
      ascender: hhea.i16(4),
      descender: hhea.i16(6),
      lineGap: hhea.i16(8),
      capHeight: hasHeights && os2.i16(88) > 0 ? os2.i16(88) : top("H"),
      xHeight: hasHeights && os2.i16(86) > 0 ? os2.i16(86) : top("x"),
    };
  };

  const instances = new Map<string, FontInstance>();
  const instance = (settings: Readonly<Record<string, number>>): FontInstance => {
    const values = axes.map((axis) => clamp(settings[axis.tag] ?? axis.defaultValue, axis.min, axis.max));
    const parts = axes.map((axis, i) => `${axis.tag}=${formatValue(values[i] ?? axis.defaultValue)}`).sort();
    const key = parts.length > 0 ? `${file}:${familyName} ${parts.join(" ")}` : `${file}:${familyName}`;
    const cached = instances.get(key);
    if (cached) return cached;
    const coords = normalize(axes, avar, values);
    const varied = coords.some((v) => v !== 0);
    const made = makeInstance({
      key, coords: varied ? coords : null, raw, gvar, hvar, gdefStore, gposRules, kernTable, baseAdvance, cmap, metricsFor,
    });
    instances.set(key, made);
    return made;
  };

  return { familyName, axes, glyphCount, unitsPerEm, instance };
}

interface InstanceParts {
  readonly key: string;
  readonly coords: Coords | null;
  readonly raw: (glyph: number) => RawGlyph;
  readonly gvar: Gvar | null;
  readonly hvar: Hvar | null;
  readonly gdefStore: ItemVariationStore | null;
  readonly gposRules: ReadonlyArray<ReadonlyArray<PairRule>>;
  readonly kernTable: ReadonlyMap<number, number> | null;
  readonly baseAdvance: (glyph: number) => number;
  readonly cmap: (codePoint: number) => number;
  readonly metricsFor: (outlineOf: (glyph: number) => ReadonlyArray<PathVerb>) => FontMetrics;
}

function makeInstance(p: InstanceParts): FontInstance {
  const { coords } = p;
  const hvarScalars = coords && p.hvar ? p.hvar.store.scalars(coords) : null;
  const gdefScalars = coords && p.gdefStore ? p.gdefStore.scalars(coords) : null;
  const pointsCache = new Map<number, Points | null>();
  const outlines = new Map<number, ReadonlyArray<PathVerb>>();
  const advances = new Map<number, number>();
  const kerns = new Map<number, number>();

  // Points with this instance's deltas applied; composite glyphs are flattened.
  const points = (glyph: number, depth: number): Points | null => {
    const cached = pointsCache.get(glyph);
    if (cached !== undefined) return cached;
    if (depth > maxDepth) throw new FontError(`composite glyph nesting deeper than ${maxDepth} at glyph ${glyph}`);
    const g = p.raw(glyph);
    let out: Points | null = null;
    if (g.kind === "simple") out = vary(glyph, g.points);
    else if (g.kind === "composite") out = compose(glyph, g.components, depth);
    pointsCache.set(glyph, out);
    return out;
  };

  const deltasFor = (glyph: number, set: PointSet) => (coords && p.gvar ? p.gvar.deltas(glyph, coords, set) : null);

  const vary = (glyph: number, base: Points): Points => {
    const n = base.xs.length;
    const set: PointSet = { xs: withPhantoms(base.xs), ys: withPhantoms(base.ys), ends: base.ends };
    const d = deltasFor(glyph, set);
    if (!d) return base;
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      xs[i] = (base.xs[i] ?? 0) + (d.dx[i] ?? 0);
      ys[i] = (base.ys[i] ?? 0) + (d.dy[i] ?? 0);
    }
    return { xs, ys, on: base.on, ends: base.ends };
  };

  const compose = (glyph: number, components: ReadonlyArray<Component>, depth: number): Points | null => {
    // Component offsets are the composite's "points" for gvar (no inference between them).
    const set: PointSet = {
      xs: withPhantoms(Float64Array.from(components, (c) => c.dx)),
      ys: withPhantoms(Float64Array.from(components, (c) => c.dy)),
      ends: [],
    };
    const d = deltasFor(glyph, set);
    const xs: Array<number> = [];
    const ys: Array<number> = [];
    const on: Array<number> = [];
    const ends: Array<number> = [];
    components.forEach((c, i) => {
      const sub = points(c.glyph, depth + 1);
      if (!sub) return;
      let ox = c.offsets ? c.dx + (d?.dx[i] ?? 0) : 0;
      let oy = c.offsets ? c.dy + (d?.dy[i] ?? 0) : 0;
      if (c.scaledOffset) {
        const tx = c.a * ox + c.c * oy;
        oy = c.b * ox + c.d * oy;
        ox = tx;
      }
      const base = xs.length;
      for (let k = 0; k < sub.xs.length; k++) {
        const x = sub.xs[k] ?? 0;
        const y = sub.ys[k] ?? 0;
        xs.push(c.a * x + c.c * y + ox);
        ys.push(c.b * x + c.d * y + oy);
        on.push(sub.on[k] ?? 0);
      }
      for (const e of sub.ends) ends.push(base + e);
    });
    if (xs.length === 0) return null;
    return { xs: Float64Array.from(xs), ys: Float64Array.from(ys), on: Uint8Array.from(on), ends };
  };

  const outline = (glyph: number): ReadonlyArray<PathVerb> => {
    const cached = outlines.get(glyph);
    if (cached) return cached;
    const pts = points(glyph, 0);
    const verbs = pts ? toVerbs(pts) : [];
    outlines.set(glyph, verbs);
    return verbs;
  };

  const advance = (glyph: number): number => {
    const cached = advances.get(glyph);
    if (cached !== undefined) return cached;
    let value = p.baseAdvance(glyph);
    if (coords) {
      // HVAR when the font has it (what FreeType and HarfBuzz use), otherwise the gvar phantom
      // points. Both round the delta to whole units, so we do too.
      if (hvarScalars && p.hvar) value += Math.round(p.hvar.advanceDelta(glyph, hvarScalars));
      else value += Math.round(phantomAdvanceDelta(glyph));
    }
    advances.set(glyph, value);
    return value;
  };

  const phantomAdvanceDelta = (glyph: number): number => {
    const g = p.raw(glyph);
    const count = g.kind === "simple" ? g.points.xs.length : g.kind === "composite" ? g.components.length : 0;
    const set: PointSet = g.kind === "simple"
      ? { xs: withPhantoms(g.points.xs), ys: withPhantoms(g.points.ys), ends: g.points.ends }
      : { xs: new Float64Array(count + 4), ys: new Float64Array(count + 4), ends: [] };
    const d = deltasFor(glyph, set);
    return d ? (d.dx[count + 1] ?? 0) - (d.dx[count] ?? 0) : 0;
  };

  const kern = (left: number, right: number): number => {
    const k = left * 65536 + right;
    const cached = kerns.get(k);
    if (cached !== undefined) return cached;
    let value = 0;
    if (p.kernTable) value = p.kernTable.get(k) ?? 0;
    else {
      for (const lookup of p.gposRules) {
        for (const rule of lookup) {
          const v = rule(left, right, gdefScalars);
          if (v !== null) { value += v; break; }
        }
      }
    }
    kerns.set(k, value);
    return value;
  };

  return {
    key: p.key,
    metrics: p.metricsFor(outline),
    glyphFor: p.cmap,
    advance,
    kern,
    outline,
  };
}

function withPhantoms(values: Float64Array): Float64Array {
  const out = new Float64Array(values.length + 4);
  out.set(values);
  return out;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const formatValue = (v: number): string => String(Math.round(v * 1000) / 1000);

function maxY(verbs: ReadonlyArray<PathVerb>): number {
  let top = 0;
  for (const v of verbs) if (v.kind !== "close") top = Math.max(top, v.y);
  return top;
}

// --- glyf -------------------------------------------------------------------------------------

function readGlyph(glyf: Bin, loca: Bin, longLoca: boolean, glyph: number, glyphCount: number): RawGlyph {
  if (glyph < 0 || glyph >= glyphCount) return empty;
  const start = longLoca ? loca.u32(glyph * 4) : loca.u16(glyph * 2) * 2;
  const end = longLoca ? loca.u32(glyph * 4 + 4) : loca.u16(glyph * 2 + 2) * 2;
  if (end <= start) return empty;
  const g = glyf.sub(start, end - start);
  const contours = g.i16(0);
  return contours >= 0 ? readSimple(g, contours) : readComposite(g, glyph);
}

function readSimple(g: Bin, contourCount: number): RawGlyph {
  if (contourCount === 0) return empty;
  const ends: Array<number> = [];
  for (let i = 0; i < contourCount; i++) ends.push(g.u16(10 + i * 2));
  const n = (ends[ends.length - 1] ?? -1) + 1;
  let at = 10 + contourCount * 2;
  at += 2 + g.u16(at); // skip instructions
  const flags = new Uint8Array(n);
  for (let i = 0; i < n;) {
    const f = g.u8(at++);
    flags[i++] = f;
    if (f & 8) {
      const repeat = g.u8(at++);
      for (let r = 0; r < repeat && i < n; r++) flags[i++] = f;
    }
  }
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  let x = 0;
  for (let i = 0; i < n; i++) {
    const f = flags[i] ?? 0;
    if (f & 2) { const v = g.u8(at++); x += f & 16 ? v : -v; }
    else if (!(f & 16)) { x += g.i16(at); at += 2; }
    xs[i] = x;
  }
  let y = 0;
  for (let i = 0; i < n; i++) {
    const f = flags[i] ?? 0;
    if (f & 4) { const v = g.u8(at++); y += f & 32 ? v : -v; }
    else if (!(f & 32)) { y += g.i16(at); at += 2; }
    ys[i] = y;
  }
  const on = Uint8Array.from(flags, (f) => f & 1);
  return { kind: "simple", points: { xs, ys, on, ends } };
}

function readComposite(g: Bin, glyph: number): RawGlyph {
  const components: Array<Component> = [];
  let at = 10;
  for (;;) {
    const flags = g.u16(at);
    const child = g.u16(at + 2);
    at += 4;
    const xy = (flags & 0x0002) !== 0;
    let dx: number;
    let dy: number;
    if (flags & 0x0001) {
      dx = xy ? g.i16(at) : g.u16(at);
      dy = xy ? g.i16(at + 2) : g.u16(at + 2);
      at += 4;
    } else {
      dx = xy ? g.i8(at) : g.u8(at);
      dy = xy ? g.i8(at + 1) : g.u8(at + 1);
      at += 2;
    }
    let a = 1, b = 0, c = 0, d = 1;
    if (flags & 0x0008) { a = d = g.f2dot14(at); at += 2; }
    else if (flags & 0x0040) { a = g.f2dot14(at); d = g.f2dot14(at + 2); at += 4; }
    else if (flags & 0x0080) { a = g.f2dot14(at); b = g.f2dot14(at + 2); c = g.f2dot14(at + 4); d = g.f2dot14(at + 6); at += 8; }
    if (child === glyph) throw new FontError(`composite glyph ${glyph} includes itself`);
    components.push({ glyph: child, dx, dy, offsets: xy, scaledOffset: (flags & 0x0800) !== 0 && (flags & 0x1000) === 0, a, b, c, d });
    if (!(flags & 0x0020)) break;
  }
  return { kind: "composite", components };
}

/** TrueType contours (quadratic, with implied on-curve midpoints between off-curve points)
 *  to path verbs. */
function toVerbs(p: Points): ReadonlyArray<PathVerb> {
  const verbs: Array<PathVerb> = [];
  let start = 0;
  for (const end of p.ends) {
    const count = end - start + 1;
    if (count <= 0) { start = end + 1; continue; }
    const x = (i: number) => p.xs[start + (i % count)] ?? 0;
    const y = (i: number) => p.ys[start + (i % count)] ?? 0;
    const on = (i: number) => (p.on[start + (i % count)] ?? 0) !== 0;
    // Start at an on-curve point: the first, else the last, else the midpoint of the two.
    let first: number;
    let sx: number;
    let sy: number;
    if (on(0)) { first = 1; sx = x(0); sy = y(0); }
    else if (on(count - 1)) { first = 0; sx = x(count - 1); sy = y(count - 1); }
    else { first = 0; sx = (x(0) + x(count - 1)) / 2; sy = (y(0) + y(count - 1)) / 2; }
    const last = on(0) ? count : on(count - 1) ? count - 1 : count;
    verbs.push({ kind: "move", x: sx, y: sy });
    let pending: { x: number; y: number } | null = null;
    for (let i = first; i < last; i++) {
      const px = x(i);
      const py = y(i);
      if (on(i)) {
        if (pending) verbs.push({ kind: "quad", cx: pending.x, cy: pending.y, x: px, y: py });
        else verbs.push({ kind: "line", x: px, y: py });
        pending = null;
      } else {
        if (pending) verbs.push({ kind: "quad", cx: pending.x, cy: pending.y, x: (pending.x + px) / 2, y: (pending.y + py) / 2 });
        pending = { x: px, y: py };
      }
    }
    if (pending) verbs.push({ kind: "quad", cx: pending.x, cy: pending.y, x: sx, y: sy });
    verbs.push({ kind: "close" });
    start = end + 1;
  }
  return verbs;
}

// --- cmap -------------------------------------------------------------------------------------

function readCmap(cmap: Bin): (codePoint: number) => number {
  const count = cmap.u16(2);
  const subtables: Array<{ platform: number; encoding: number; at: number; format: number }> = [];
  for (let i = 0; i < count; i++) {
    const at = cmap.u32(4 + i * 8 + 4);
    subtables.push({ platform: cmap.u16(4 + i * 8), encoding: cmap.u16(4 + i * 8 + 2), at, format: cmap.u16(at) });
  }
  const pick = (platform: number, encodings: ReadonlyArray<number> | null, format: number) =>
    subtables.find((s) => s.platform === platform && (encodings === null || encodings.includes(s.encoding)) && s.format === format);
  const chosen = pick(3, [10], 12) ?? pick(0, [4, 6], 12) ?? pick(3, [1], 4) ?? pick(0, null, 4) ?? pick(3, [0], 4);
  if (!chosen) throw new FontError("font has no Unicode cmap (format 4 or 12)");
  const sub = cmap.sub(chosen.at);
  const lookup = chosen.format === 12 ? format12(sub) : format4(sub);
  const cache = new Map<number, number>();
  return (codePoint) => {
    const hit = cache.get(codePoint);
    if (hit !== undefined) return hit;
    const glyph = lookup(codePoint);
    cache.set(codePoint, glyph);
    return glyph;
  };
}

function format4(t: Bin): (c: number) => number {
  const segX2 = t.u16(6);
  const segs = segX2 / 2;
  const endsAt = 14;
  const startsAt = 16 + segX2;
  const deltasAt = 16 + segX2 * 2;
  const rangesAt = 16 + segX2 * 3;
  return (c) => {
    if (c > 0xffff) return 0;
    let lo = 0;
    let hi = segs - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (t.u16(endsAt + mid * 2) < c) lo = mid + 1;
      else hi = mid;
    }
    const startCode = t.u16(startsAt + lo * 2);
    if (t.u16(endsAt + lo * 2) < c || startCode > c) return 0;
    const delta = t.i16(deltasAt + lo * 2);
    const rangeOffset = t.u16(rangesAt + lo * 2);
    if (rangeOffset === 0) return (c + delta) & 0xffff;
    const glyph = t.u16(rangesAt + lo * 2 + rangeOffset + (c - startCode) * 2);
    return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
  };
}

function format12(t: Bin): (c: number) => number {
  const groups = t.u32(12);
  return (c) => {
    let lo = 0;
    let hi = groups - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const at = 16 + mid * 12;
      if (c < t.u32(at)) hi = mid - 1;
      else if (c > t.u32(at + 4)) lo = mid + 1;
      else return t.u32(at + 8) + (c - t.u32(at));
    }
    return 0;
  };
}

// --- name -------------------------------------------------------------------------------------

function readFamilyName(name: Bin | null): string {
  if (!name) return "Unnamed";
  const count = name.u16(2);
  const strings = name.u16(4);
  const records = Array.from({ length: count }, (_, i) => {
    const at = 6 + i * 12;
    return { platform: name.u16(at), language: name.u16(at + 4), id: name.u16(at + 6), length: name.u16(at + 8), offset: name.u16(at + 10) };
  });
  const decode = (r: (typeof records)[number]): string => {
    const bytes = name.slice(strings + r.offset, r.length);
    if (r.platform === 1) return String.fromCharCode(...bytes);
    let s = "";
    for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode(((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0));
    return s;
  };
  const find = (id: number): string | null => {
    const best = records.find((r) => r.id === id && r.platform === 3 && r.language === 0x409)
      ?? records.find((r) => r.id === id && (r.platform === 3 || r.platform === 0))
      ?? records.find((r) => r.id === id && r.platform === 1);
    return best ? decode(best) : null;
  };
  const typographic = find(16);
  if (typographic) return typographic;
  // Variable fonts often name their default instance in id 1 ("Figtree Light"); the
  // typographic subfamily (id 17) tells us which suffix to drop.
  const family = find(1) ?? "Unnamed";
  const style = find(17);
  return style && style !== "Regular" && family.endsWith(` ${style}`) ? family.slice(0, -style.length - 1) : family;
}

// --- kerning ----------------------------------------------------------------------------------

function readGdefStore(gdef: Bin | null): ItemVariationStore | null {
  if (!gdef || gdef.u16(0) !== 1 || gdef.u16(2) < 3) return null;
  const at = gdef.u32(14);
  return at === 0 ? null : new ItemVariationStore(gdef.sub(at));
}

/** Pair-kerning lookups of the 'kern' feature (Latin script, else default script), each a list
 *  of subtable rules. A lookup applies its first matching subtable; lookups add up. */
function readGposKerning(gpos: Bin, store: ItemVariationStore | null): ReadonlyArray<ReadonlyArray<PairRule>> {
  const scripts = gpos.u16(4);
  const features = gpos.u16(6);
  const lookups = gpos.u16(8);
  const scriptCount = gpos.u16(scripts);
  const scriptRecords = Array.from({ length: scriptCount }, (_, i) => ({ tag: gpos.tag(scripts + 2 + i * 6), at: scripts + gpos.u16(scripts + 2 + i * 6 + 4) }));
  const script = scriptRecords.find((s) => s.tag === "latn") ?? scriptRecords.find((s) => s.tag === "DFLT") ?? scriptRecords[0];
  const featureCount = gpos.u16(features);
  let featureIndices: Array<number> = Array.from({ length: featureCount }, (_, i) => i);
  if (script) {
    // The default language system, else the first listed one (record: tag, then offset).
    let langSys = gpos.u16(script.at);
    if (langSys === 0 && gpos.u16(script.at + 2) > 0) langSys = gpos.u16(script.at + 4 + 4);
    if (langSys !== 0) {
      const at = script.at + langSys;
      const n = gpos.u16(at + 4);
      featureIndices = Array.from({ length: n }, (_, i) => gpos.u16(at + 6 + i * 2));
    }
  }
  const lookupIndices = new Set<number>();
  for (const f of featureIndices) {
    if (f >= featureCount) continue;
    const rec = features + 2 + f * 6;
    if (gpos.tag(rec) !== "kern") continue;
    const feature = features + gpos.u16(rec + 4);
    const n = gpos.u16(feature + 2);
    for (let i = 0; i < n; i++) lookupIndices.add(gpos.u16(feature + 4 + i * 2));
  }
  const lookupCount = gpos.u16(lookups);
  const result: Array<ReadonlyArray<PairRule>> = [];
  for (const index of [...lookupIndices].sort((a, b) => a - b)) {
    if (index >= lookupCount) continue;
    const lookup = lookups + gpos.u16(lookups + 2 + index * 2);
    const type = gpos.u16(lookup);
    const subCount = gpos.u16(lookup + 4);
    const rules: Array<PairRule> = [];
    for (let s = 0; s < subCount; s++) {
      let at = lookup + gpos.u16(lookup + 6 + s * 2);
      let subType = type;
      if (type === 9) {
        subType = gpos.u16(at + 2);
        at += gpos.u32(at + 4);
      }
      if (subType !== 2) continue;
      const rule = pairPositioning(gpos.sub(at), store);
      if (rule) rules.push(rule);
    }
    if (rules.length > 0) result.push(rules);
  }
  return result;
}

const bitCount = (v: number): number => {
  let n = 0;
  for (let x = v; x; x &= x - 1) n++;
  return n;
};

function pairPositioning(sub: Bin, store: ItemVariationStore | null): PairRule | null {
  const format = sub.u16(0);
  const coverage = readCoverage(sub.sub(sub.u16(2)));
  const format1 = sub.u16(4);
  const format2 = sub.u16(6);
  const recordSize = (bitCount(format1) + bitCount(format2)) * 2;
  // The horizontal advance adjustment of the first glyph, plus its variation delta. Device
  // offsets count from the PairSet table in format 1 and from the subtable in format 2.
  const xAdvance = (at: number, scalars: Float64Array | null, base: number): number => {
    let p = at;
    let v = 0;
    if (format1 & 0x0001) p += 2;
    if (format1 & 0x0002) p += 2;
    if (format1 & 0x0004) { v += sub.i16(p); p += 2; }
    if (format1 & 0x0008) p += 2;
    if (format1 & 0x0010) p += 2;
    if (format1 & 0x0020) p += 2;
    if (format1 & 0x0040) {
      const device = sub.u16(p);
      if (device !== 0 && scalars && store && sub.u16(base + device + 4) === 0x8000) v += store.delta(sub.u16(base + device), sub.u16(base + device + 2), scalars);
    }
    return v;
  };
  if (format === 1) {
    const sets = new Map<number, { readonly at: number; readonly records: ReadonlyMap<number, number> }>();
    const pairSet = (index: number): { readonly at: number; readonly records: ReadonlyMap<number, number> } => {
      const cached = sets.get(index);
      if (cached) return cached;
      const at = sub.u16(10 + index * 2);
      const n = sub.u16(at);
      const map = new Map<number, number>();
      for (let i = 0; i < n; i++) {
        const rec = at + 2 + i * (2 + recordSize);
        map.set(sub.u16(rec), rec + 2);
      }
      const set = { at, records: map };
      sets.set(index, set);
      return set;
    };
    return (left, right, scalars) => {
      const index = coverage.get(left);
      if (index === undefined) return null;
      const set = pairSet(index);
      const rec = set.records.get(right);
      return rec === undefined ? null : xAdvance(rec, scalars, set.at);
    };
  }
  if (format === 2) {
    const class1 = readClassDef(sub.sub(sub.u16(8)));
    const class2 = readClassDef(sub.sub(sub.u16(10)));
    const class1Count = sub.u16(12);
    const class2Count = sub.u16(14);
    return (left, right, scalars) => {
      if (!coverage.has(left)) return null;
      const c1 = class1.get(left) ?? 0;
      const c2 = class2.get(right) ?? 0;
      if (c1 >= class1Count || c2 >= class2Count) return 0;
      return xAdvance(16 + (c1 * class2Count + c2) * recordSize, scalars, 0);
    };
  }
  return null;
}

function readCoverage(t: Bin): ReadonlyMap<number, number> {
  const map = new Map<number, number>();
  const format = t.u16(0);
  const n = t.u16(2);
  if (format === 1) for (let i = 0; i < n; i++) map.set(t.u16(4 + i * 2), i);
  else if (format === 2) {
    for (let i = 0; i < n; i++) {
      const at = 4 + i * 6;
      const start = t.u16(at);
      const end = t.u16(at + 2);
      const index = t.u16(at + 4);
      for (let g = start; g <= end; g++) map.set(g, index + g - start);
    }
  } else throw new FontError(`unknown coverage format ${format}`);
  return map;
}

function readClassDef(t: Bin): ReadonlyMap<number, number> {
  const map = new Map<number, number>();
  const format = t.u16(0);
  if (format === 1) {
    const first = t.u16(2);
    const n = t.u16(4);
    for (let i = 0; i < n; i++) map.set(first + i, t.u16(6 + i * 2));
  } else if (format === 2) {
    const n = t.u16(2);
    for (let i = 0; i < n; i++) {
      const at = 4 + i * 6;
      const cls = t.u16(at + 4);
      for (let g = t.u16(at); g <= t.u16(at + 2); g++) map.set(g, cls);
    }
  } else throw new FontError(`unknown class definition format ${format}`);
  return map;
}

/** Legacy 'kern' table, format 0 horizontal pairs. */
function readKernTable(kern: Bin | null): ReadonlyMap<number, number> | null {
  if (!kern || kern.u16(0) !== 0) return null;
  const pairs = new Map<number, number>();
  let at = 4;
  for (let t = 0; t < kern.u16(2); t++) {
    const length = kern.u16(at + 2);
    const coverage = kern.u16(at + 4);
    if (coverage >> 8 === 0 && (coverage & 0x7) === 1) {
      const n = kern.u16(at + 6);
      for (let i = 0; i < n; i++) {
        const rec = at + 14 + i * 6;
        pairs.set(kern.u16(rec) * 65536 + kern.u16(rec + 2), kern.i16(rec + 4));
      }
    }
    at += length;
  }
  return pairs.size > 0 ? pairs : null;
}
