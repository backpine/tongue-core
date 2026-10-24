// Bounds-checked big-endian reads over font data, and the sfnt table directory. Font files are
// untrusted input: every read is checked so a malformed font throws a FontError instead of
// reading garbage.

export class FontError extends Error {
  override readonly name = "FontError";
}

/** A byte range read big-endian. Offsets are relative to the start of the range. */
export class Bin {
  readonly view: DataView;
  readonly length: number;

  constructor(readonly bytes: Uint8Array, readonly start = 0, length = bytes.byteLength - start) {
    if (start < 0 || length < 0 || start + length > bytes.byteLength) {
      throw new FontError(`range ${start}+${length} lies outside ${bytes.byteLength} bytes`);
    }
    this.length = length;
    this.view = new DataView(bytes.buffer, bytes.byteOffset + start, length);
  }

  private check(at: number, size: number): void {
    if (!(at >= 0 && at + size <= this.length)) throw new FontError(`read of ${size} bytes at ${at} overruns a ${this.length}-byte table`);
  }

  u8(at: number): number { this.check(at, 1); return this.view.getUint8(at); }
  i8(at: number): number { this.check(at, 1); return this.view.getInt8(at); }
  u16(at: number): number { this.check(at, 2); return this.view.getUint16(at); }
  i16(at: number): number { this.check(at, 2); return this.view.getInt16(at); }
  u24(at: number): number { this.check(at, 3); return (this.view.getUint16(at) << 8) | this.view.getUint8(at + 2); }
  u32(at: number): number { this.check(at, 4); return this.view.getUint32(at); }
  i32(at: number): number { this.check(at, 4); return this.view.getInt32(at); }
  /** 2.14 fixed point, used for normalized variation coordinates and component scales. */
  f2dot14(at: number): number { return this.i16(at) / 16384; }
  /** 16.16 fixed point. */
  fixed(at: number): number { return this.i32(at) / 65536; }
  tag(at: number): string {
    this.check(at, 4);
    return String.fromCharCode(this.view.getUint8(at), this.view.getUint8(at + 1), this.view.getUint8(at + 2), this.view.getUint8(at + 3));
  }
  /** A sub-range; `length` defaults to the rest of this range. */
  sub(at: number, length?: number): Bin {
    const size = length ?? this.length - at;
    this.check(at, size);
    return new Bin(this.bytes, this.start + at, size);
  }
  /** The raw bytes of a sub-range (a view, not a copy). */
  slice(at: number, length: number): Uint8Array {
    this.check(at, length);
    return this.bytes.subarray(this.start + at, this.start + at + length);
  }
}

/** Sequential reads over a Bin. */
export class Cursor {
  constructor(readonly bin: Bin, public pos = 0) {}
  u8(): number { const v = this.bin.u8(this.pos); this.pos += 1; return v; }
  i8(): number { const v = this.bin.i8(this.pos); this.pos += 1; return v; }
  u16(): number { const v = this.bin.u16(this.pos); this.pos += 2; return v; }
  i16(): number { const v = this.bin.i16(this.pos); this.pos += 2; return v; }
  u32(): number { const v = this.bin.u32(this.pos); this.pos += 4; return v; }
  f2dot14(): number { const v = this.bin.f2dot14(this.pos); this.pos += 2; return v; }
  bytes(length: number): Uint8Array { const v = this.bin.slice(this.pos, length); this.pos += length; return v; }
}

export interface TableRecord {
  readonly tag: string;
  readonly checksum: number;
  readonly offset: number;
  readonly length: number;
}

const trueType = 0x00010000;
const appleTrue = 0x74727565; // 'true'
const openTypeCff = 0x4f54544f; // 'OTTO'

/** Reads the sfnt header and table records. Only TrueType-flavored fonts are accepted. */
export function readTables(bytes: Uint8Array): ReadonlyMap<string, TableRecord> {
  const bin = new Bin(bytes);
  const version = bin.u32(0);
  if (version === openTypeCff) throw new FontError("CFF-outline (OTTO) fonts are not supported; use a TrueType (glyf) font");
  if (version !== trueType && version !== appleTrue) throw new FontError(`not an sfnt font (version 0x${version.toString(16)})`);
  const count = bin.u16(4);
  const tables = new Map<string, TableRecord>();
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    const record = { tag: bin.tag(at), checksum: bin.u32(at + 4), offset: bin.u32(at + 8), length: bin.u32(at + 12) };
    if (record.offset + record.length > bytes.byteLength) throw new FontError(`table '${record.tag}' runs past the end of the file`);
    tables.set(record.tag, record);
  }
  return tables;
}

/** The sfnt checksum: the sum of the data as big-endian u32 words, zero-padded to 4 bytes. */
export function checksum(data: Uint8Array): number {
  let sum = 0;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const whole = data.byteLength & ~3;
  for (let i = 0; i < whole; i += 4) sum = (sum + view.getUint32(i)) >>> 0;
  if (whole < data.byteLength) {
    let last = 0;
    for (let i = whole; i < whole + 4; i++) last = (last << 8) | (i < data.byteLength ? view.getUint8(i) : 0);
    sum = (sum + (last >>> 0)) >>> 0;
  }
  return sum;
}
