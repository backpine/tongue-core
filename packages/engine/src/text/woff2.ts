// WOFF2 → sfnt (TrueType). Used by the asset importer so every runtime only ever reads plain
// TrueType files. Brotli is passed in (node:zlib at import time) because it's a platform codec,
// not a font format; everything else (table directory, the glyf/loca transform, the hmtx
// transform, checksums) is decoded here.
import { Bin, Cursor, FontError, checksum } from "./sfnt.ts";

const knownTags: ReadonlyArray<string> = [
  "cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT",
  "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE", "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH",
  "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar", "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar",
  "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop", "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill",
];

interface Entry {
  readonly tag: string;
  readonly transformed: boolean;
  readonly origLength: number;
  readonly storedLength: number;
}

function base128(c: Cursor): number {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    const b = c.u8();
    if (i === 0 && b === 0x80) throw new FontError("WOFF2 UIntBase128 has a leading zero");
    if (value > 0x01ffffff) throw new FontError("WOFF2 UIntBase128 overflows 32 bits");
    value = value * 128 + (b & 0x7f);
    if (!(b & 0x80)) return value;
  }
  throw new FontError("WOFF2 UIntBase128 is longer than 5 bytes");
}

function uint255(c: Cursor): number {
  const code = c.u8();
  if (code === 253) return c.u16();
  if (code === 255) return c.u8() + 253;
  if (code === 254) return c.u8() + 506;
  return code;
}

export function woff2ToSfnt(bytes: Uint8Array, brotliDecompress: (input: Uint8Array) => Uint8Array): Uint8Array {
  const bin = new Bin(bytes);
  if (bin.u32(0) !== 0x774f4632) throw new FontError("not a WOFF2 file (bad signature)");
  const flavor = bin.u32(4);
  if (flavor === 0x74746366) throw new FontError("WOFF2 font collections are not supported");
  const tableCount = bin.u16(12);
  const compressedSize = bin.u32(20);
  const c = new Cursor(bin, 48);
  const entries: Array<Entry> = [];
  for (let i = 0; i < tableCount; i++) {
    const flags = c.u8();
    const index = flags & 0x3f;
    const tag = index === 63 ? bin.tag(c.pos) : knownTags[index];
    if (index === 63) c.pos += 4;
    if (tag === undefined) throw new FontError(`WOFF2 table ${i} has unknown tag index ${index}`);
    const version = (flags >> 6) & 3;
    const origLength = base128(c);
    // glyf and loca use version 0 for "transformed"; every other table uses 0 for "as is".
    const transformed = tag === "glyf" || tag === "loca" ? version === 0 : version !== 0;
    const storedLength = transformed ? base128(c) : origLength;
    entries.push({ tag, transformed, origLength, storedLength });
  }
  const data = brotliDecompress(bin.slice(c.pos, compressedSize));
  const stored = new Map<string, Uint8Array>();
  let at = 0;
  for (const e of entries) {
    if (at + e.storedLength > data.byteLength) throw new FontError(`WOFF2 table '${e.tag}' runs past the decompressed data`);
    stored.set(e.tag, data.subarray(at, at + e.storedLength));
    at += e.storedLength;
  }

  const tables = new Map<string, Uint8Array>();
  for (const e of entries) {
    const body = stored.get(e.tag);
    if (body && !e.transformed) tables.set(e.tag, body);
  }
  const glyfEntry = entries.find((e) => e.tag === "glyf");
  let xMins: Int16Array | null = null;
  if (glyfEntry?.transformed) {
    const glyfData = stored.get("glyf");
    if (!glyfData) throw new FontError("WOFF2 transformed glyf data is missing");
    const rebuilt = rebuildGlyf(glyfData);
    tables.set("glyf", rebuilt.glyf);
    tables.set("loca", rebuilt.loca);
    xMins = rebuilt.xMins;
    const headData = tables.get("head");
    if (!headData) throw new FontError("WOFF2 font has no head table");
    const head = Uint8Array.from(headData);
    new DataView(head.buffer).setInt16(50, rebuilt.longLoca ? 1 : 0);
    tables.set("head", head);
  }
  const hmtxEntry = entries.find((e) => e.tag === "hmtx");
  if (hmtxEntry?.transformed) {
    const hmtxData = stored.get("hmtx");
    const hhea = tables.get("hhea");
    const maxp = tables.get("maxp");
    if (!hmtxData || !hhea || !maxp || !xMins) throw new FontError("WOFF2 hmtx transform needs glyf, hhea and maxp");
    tables.set("hmtx", rebuildHmtx(hmtxData, new Bin(hhea).u16(34), new Bin(maxp).u16(4), xMins));
  }
  return assemble(flavor, tables);
}

// --- glyf ---------------------------------------------------------------------------------------

interface RebuiltGlyf {
  readonly glyf: Uint8Array;
  readonly loca: Uint8Array;
  readonly longLoca: boolean;
  readonly xMins: Int16Array;
}

/** Growable big-endian byte writer. */
class Writer {
  private buf = new Uint8Array(1024);
  private view = new DataView(this.buf.buffer);
  length = 0;
  private room(n: number): void {
    if (this.length + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.length + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }
  u8(v: number): void { this.room(1); this.view.setUint8(this.length, v); this.length += 1; }
  u16(v: number): void { this.room(2); this.view.setUint16(this.length, v); this.length += 2; }
  i16(v: number): void { this.room(2); this.view.setInt16(this.length, v); this.length += 2; }
  u32(v: number): void { this.room(4); this.view.setUint32(this.length, v); this.length += 4; }
  bytes(b: Uint8Array): void { this.room(b.length); this.buf.set(b, this.length); this.length += b.length; }
  pad(to: number): void { while (this.length % to !== 0) this.u8(0); }
  done(): Uint8Array { return this.buf.slice(0, this.length); }
}

function rebuildGlyf(data: Uint8Array): RebuiltGlyf {
  const bin = new Bin(data);
  const options = bin.u16(2);
  const glyphCount = bin.u16(4);
  const indexFormat = bin.u16(6);
  const sizes = Array.from({ length: 7 }, (_, i) => bin.u32(8 + i * 4));
  let offset = 36;
  const streams = sizes.map((size) => {
    const s = new Cursor(bin.sub(offset, size));
    offset += size;
    return s;
  });
  const [contourStream, pointStream, flagStream, glyphStream, compositeStream, bboxStream, instructionStream] = streams;
  if (!contourStream || !pointStream || !flagStream || !glyphStream || !compositeStream || !bboxStream || !instructionStream) {
    throw new FontError("WOFF2 glyf transform is missing a stream");
  }
  const bboxBitmap = bboxStream.bytes(4 * Math.floor((glyphCount + 31) / 32));
  const overlapBitmap = options & 1 ? bin.slice(offset, Math.floor((glyphCount + 7) / 8)) : null;
  const bitSet = (bitmap: Uint8Array | null, i: number) => bitmap !== null && ((bitmap[i >> 3] ?? 0) & (0x80 >> (i & 7))) !== 0;

  const out = new Writer();
  const offsets: Array<number> = [];
  const xMins = new Int16Array(glyphCount);
  for (let g = 0; g < glyphCount; g++) {
    offsets.push(out.length);
    const contours = contourStream.i16();
    const hasBox = bitSet(bboxBitmap, g);
    if (contours === 0) {
      if (hasBox) throw new FontError(`WOFF2 empty glyph ${g} has a bounding box`);
      continue;
    }
    if (contours === -1) {
      if (!hasBox) throw new FontError(`WOFF2 composite glyph ${g} has no bounding box`);
      const box = [bboxStream.i16(), bboxStream.i16(), bboxStream.i16(), bboxStream.i16()];
      const start = compositeStream.pos;
      let instructions = false;
      for (;;) {
        const flags = compositeStream.u16();
        compositeStream.pos += 2 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
        if (flags & 0x100) instructions = true;
        if (!(flags & 0x20)) break;
      }
      const components = compositeStream.bin.slice(start, compositeStream.pos - start);
      out.i16(-1);
      for (const v of box) out.i16(v ?? 0);
      out.bytes(components);
      if (instructions) {
        const length = uint255(glyphStream);
        out.u16(length);
        out.bytes(instructionStream.bytes(length));
      }
      xMins[g] = box[0] ?? 0;
      out.pad(4);
      continue;
    }
    // Simple glyph: points per contour, one flag byte per point, triplet-coded coordinates.
    const ends: Array<number> = [];
    let total = 0;
    for (let k = 0; k < contours; k++) {
      total += uint255(pointStream);
      ends.push(total - 1);
    }
    const xs = new Int32Array(total);
    const ys = new Int32Array(total);
    const onCurve = new Uint8Array(total);
    let x = 0;
    let y = 0;
    for (let i = 0; i < total; i++) {
      const raw = flagStream.u8();
      onCurve[i] = raw >> 7 ? 0 : 1;
      const [dx, dy] = triplet(raw & 0x7f, glyphStream);
      x += dx;
      y += dy;
      xs[i] = x;
      ys[i] = y;
    }
    const instructionLength = uint255(glyphStream);
    const instructions = instructionStream.bytes(instructionLength);
    let box: ReadonlyArray<number>;
    if (hasBox) box = [bboxStream.i16(), bboxStream.i16(), bboxStream.i16(), bboxStream.i16()];
    else {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < total; i++) {
        const px = xs[i] ?? 0;
        const py = ys[i] ?? 0;
        x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py);
      }
      box = total > 0 ? [x0, y0, x1, y1] : [0, 0, 0, 0];
    }
    xMins[g] = box[0] ?? 0;
    writeSimple(out, ends, xs, ys, onCurve, instructions, box, bitSet(overlapBitmap, g));
    out.pad(4);
  }
  offsets.push(out.length);
  const glyf = out.done();
  // Short loca stores offset/2 in 16 bits; fall back to long offsets if the glyphs got bigger.
  const longLoca = indexFormat === 1 || glyf.length > 0x1fffe;
  const loca = new Writer();
  for (const o of offsets) {
    if (longLoca) loca.u32(o);
    else loca.u16(o / 2);
  }
  return { glyf, loca: loca.done(), longLoca, xMins };
}

/** WOFF2 triplet encoding: the flag picks how many bytes follow and how they split into dx, dy. */
function triplet(flag: number, c: Cursor): readonly [number, number] {
  const sign = (f: number, v: number) => (f & 1 ? v : -v);
  if (flag < 10) return [0, sign(flag, ((flag & 14) << 7) + c.u8())];
  if (flag < 20) return [sign(flag, (((flag - 10) & 14) << 7) + c.u8()), 0];
  if (flag < 84) {
    const b0 = flag - 20;
    const b1 = c.u8();
    return [sign(flag, 1 + (b0 & 0x30) + (b1 >> 4)), sign(flag >> 1, 1 + ((b0 & 0x0c) << 2) + (b1 & 0x0f))];
  }
  if (flag < 120) {
    const b0 = flag - 84;
    const b1 = c.u8();
    const b2 = c.u8();
    return [sign(flag, 1 + (Math.floor(b0 / 12) << 8) + b1), sign(flag >> 1, 1 + (((b0 % 12) >> 2) << 8) + b2)];
  }
  if (flag < 124) {
    const b1 = c.u8();
    const b2 = c.u8();
    const b3 = c.u8();
    return [sign(flag, (b1 << 4) + (b2 >> 4)), sign(flag >> 1, ((b2 & 0x0f) << 8) + b3)];
  }
  const b1 = c.u8();
  const b2 = c.u8();
  const b3 = c.u8();
  const b4 = c.u8();
  return [sign(flag, (b1 << 8) + b2), sign(flag >> 1, (b3 << 8) + b4)];
}

/** A TrueType simple glyph with compact flags: short vectors, "same" coordinates and repeats. */
function writeSimple(out: Writer, ends: ReadonlyArray<number>, xs: Int32Array, ys: Int32Array, onCurve: Uint8Array, instructions: Uint8Array, box: ReadonlyArray<number>, overlap: boolean): void {
  out.i16(ends.length);
  for (const v of box) out.i16(v);
  for (const e of ends) out.u16(e);
  out.u16(instructions.length);
  out.bytes(instructions);
  const n = xs.length;
  const flags = new Uint8Array(n);
  const xBytes = new Writer();
  const yBytes = new Writer();
  let px = 0;
  let py = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i] ?? 0;
    const y = ys[i] ?? 0;
    const dx = x - px;
    const dy = y - py;
    px = x;
    py = y;
    let f = onCurve[i] ? 0x01 : 0;
    if (i === 0 && overlap) f |= 0x40;
    if (dx === 0) f |= 0x10;
    else if (dx >= -255 && dx <= 255) { f |= 0x02 | (dx > 0 ? 0x10 : 0); xBytes.u8(Math.abs(dx)); }
    else xBytes.i16(dx);
    if (dy === 0) f |= 0x20;
    else if (dy >= -255 && dy <= 255) { f |= 0x04 | (dy > 0 ? 0x20 : 0); yBytes.u8(Math.abs(dy)); }
    else yBytes.i16(dy);
    flags[i] = f;
  }
  for (let i = 0; i < n;) {
    const f = flags[i] ?? 0;
    let run = 0;
    while (run < 255 && i + 1 + run < n && flags[i + 1 + run] === f) run++;
    if (run > 0) { out.u8(f | 0x08); out.u8(run); }
    else out.u8(f);
    i += 1 + run;
  }
  out.bytes(xBytes.done());
  out.bytes(yBytes.done());
}

function rebuildHmtx(data: Uint8Array, hMetrics: number, glyphCount: number, xMins: Int16Array): Uint8Array {
  const c = new Cursor(new Bin(data));
  const flags = c.u8();
  const advances = Array.from({ length: hMetrics }, () => c.u16());
  const lsbs = flags & 1 ? Array.from({ length: hMetrics }, (_, i) => xMins[i] ?? 0) : Array.from({ length: hMetrics }, () => c.i16());
  const extra = glyphCount - hMetrics;
  const rest = flags & 2 ? Array.from({ length: extra }, (_, i) => xMins[hMetrics + i] ?? 0) : Array.from({ length: extra }, () => c.i16());
  const out = new Writer();
  for (let i = 0; i < hMetrics; i++) { out.u16(advances[i] ?? 0); out.i16(lsbs[i] ?? 0); }
  for (const v of rest) out.i16(v);
  return out.done();
}

// --- sfnt assembly ------------------------------------------------------------------------------

function assemble(flavor: number, tables: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const tags = [...tables.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const n = tags.length;
  const log2 = 31 - Math.clz32(n); // floor(log2(n)), in exact integer math
  const out = new Writer();
  out.u32(flavor);
  out.u16(n);
  out.u16(2 ** log2 * 16);
  out.u16(log2);
  out.u16(n * 16 - 2 ** log2 * 16);
  let offset = 12 + n * 16;
  const placed: Array<{ data: Uint8Array; offset: number }> = [];
  for (const tag of tags) {
    const original = tables.get(tag);
    if (!original) continue;
    const data = tag === "head" ? Uint8Array.from(original) : original;
    // The head checksum is computed with checkSumAdjustment zeroed.
    if (tag === "head") new DataView(data.buffer).setUint32(8, 0);
    for (let i = 0; i < 4; i++) out.u8(tag.charCodeAt(i));
    out.u32(checksum(data));
    out.u32(offset);
    out.u32(data.length);
    placed.push({ data, offset });
    offset += (data.length + 3) & ~3;
  }
  for (const p of placed) {
    out.bytes(p.data);
    out.pad(4);
  }
  const font = out.done();
  const headIndex = tags.indexOf("head");
  if (headIndex >= 0) {
    const view = new DataView(font.buffer);
    const headOffset = view.getUint32(12 + headIndex * 16 + 8);
    view.setUint32(headOffset + 8, (0xb1b0afba - checksum(font)) >>> 0);
  }
  return font;
}
