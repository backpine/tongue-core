// A small MP4 reader: the first H.264 video track of a file, as WebCodecs wants it (a codec string,
// the avcC description) and its samples (where each one's bytes are, its times, whether it is a
// keyframe). Enough for the proxies import writes; not a general demuxer (no fragments, no edit
// lists, no other codecs).

export interface Mp4Sample {
  /** Byte offset of the sample in the file, and its size. */
  readonly offset: number;
  readonly size: number;
  /** Decode and presentation times, in the track's timescale. */
  readonly dts: number;
  readonly cts: number;
  readonly duration: number;
  readonly key: boolean;
}

export interface Mp4Video {
  /** The RFC 6381 codec string: avc1.64001f. */
  readonly codec: string;
  /** The avcC box's contents: VideoDecoder's `description`. */
  readonly description: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** Units per second of the sample times. */
  readonly timescale: number;
  /** In decode order. */
  readonly samples: ReadonlyArray<Mp4Sample>;
}

export class Mp4Error extends Error {
  override readonly name = "Mp4Error";
}

interface Box {
  readonly type: string;
  /** Where its contents start and end, in the file. */
  readonly start: number;
  readonly end: number;
}

class Reader {
  private readonly view: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  u8(at: number): number {
    if (at + 1 > this.bytes.length) throw new Mp4Error("The file ends inside a box.");
    return this.view.getUint8(at);
  }
  u16(at: number): number {
    if (at + 2 > this.bytes.length) throw new Mp4Error("The file ends inside a box.");
    return this.view.getUint16(at);
  }
  u32(at: number): number {
    if (at + 4 > this.bytes.length) throw new Mp4Error("The file ends inside a box.");
    return this.view.getUint32(at);
  }
  i32(at: number): number {
    if (at + 4 > this.bytes.length) throw new Mp4Error("The file ends inside a box.");
    return this.view.getInt32(at);
  }
  u64(at: number): number {
    const high = this.u32(at), low = this.u32(at + 4);
    const value = high * 2 ** 32 + low;
    if (!Number.isSafeInteger(value)) throw new Mp4Error("A 64-bit value is too large.");
    return value;
  }
  type(at: number): string {
    return String.fromCharCode(this.u8(at), this.u8(at + 1), this.u8(at + 2), this.u8(at + 3));
  }

  /** The boxes between two offsets. */
  boxes(start: number, end: number): ReadonlyArray<Box> {
    const out: Array<Box> = [];
    let at = start;
    while (at + 8 <= end) {
      let size = this.u32(at);
      const type = this.type(at + 4);
      let header = 8;
      if (size === 1) { size = this.u64(at + 8); header = 16; }
      else if (size === 0) size = end - at;
      if (size < header || at + size > end) throw new Mp4Error(`The ${type} box doesn't fit in its parent.`);
      out.push({ type, start: at + header, end: at + size });
      at += size;
    }
    return out;
  }

  child(parent: Box, type: string): Box | null {
    return this.boxes(parent.start, parent.end).find((b) => b.type === type) ?? null;
  }

  need(parent: Box, type: string): Box {
    const box = this.child(parent, type);
    if (!box) throw new Mp4Error(`No ${type} box in ${parent.type}.`);
    return box;
  }
}

const hex2 = (v: number) => v.toString(16).padStart(2, "0");

/** Entry counts come from the file; a count that couldn't fit its box is refused before looping. */
function entries(r: Reader, box: Box, countAt: number, entrySize: number): number {
  const count = r.u32(countAt);
  if (countAt + 4 + count * entrySize > box.end) throw new Mp4Error(`The ${box.type} box is shorter than its entries.`);
  return count;
}

export function demuxMp4(bytes: Uint8Array): Mp4Video {
  const r = new Reader(bytes);
  const moov = r.boxes(0, bytes.length).find((b) => b.type === "moov");
  if (!moov) throw new Mp4Error("No moov box: not an MP4 file, or not one written with its index.");
  for (const trak of r.boxes(moov.start, moov.end).filter((b) => b.type === "trak")) {
    const mdia = r.need(trak, "mdia");
    const hdlr = r.need(mdia, "hdlr");
    if (r.type(hdlr.start + 8) !== "vide") continue;
    return videoTrack(r, mdia);
  }
  throw new Mp4Error("No video track.");
}

function videoTrack(r: Reader, mdia: Box): Mp4Video {
  const mdhd = r.need(mdia, "mdhd");
  const timescale = r.u8(mdhd.start) === 1 ? r.u32(mdhd.start + 20) : r.u32(mdhd.start + 12);
  const stbl = r.need(r.need(mdia, "minf"), "stbl");

  // The sample entry: a visual sample entry (78 bytes) with avcC inside.
  const stsd = r.need(stbl, "stsd");
  const [entry] = r.boxes(stsd.start + 8, stsd.end);
  if (!entry || (entry.type !== "avc1" && entry.type !== "avc3")) throw new Mp4Error(`The video isn't H.264 (${entry?.type ?? "no sample entry"}).`);
  const width = r.u16(entry.start + 24), height = r.u16(entry.start + 26);
  const avcC = r.boxes(entry.start + 78, entry.end).find((b) => b.type === "avcC");
  if (!avcC) throw new Mp4Error("The H.264 sample entry has no avcC box.");
  const description = r.bytes.slice(avcC.start, avcC.end);
  const codec = `avc1.${hex2(r.u8(avcC.start + 1))}${hex2(r.u8(avcC.start + 2))}${hex2(r.u8(avcC.start + 3))}`;

  // Sizes.
  const stsz = r.need(stbl, "stsz");
  const fixed = r.u32(stsz.start + 4);
  const count = fixed === 0 ? entries(r, stsz, stsz.start + 8, 4) : r.u32(stsz.start + 8);
  const sizeOf = (i: number) => (fixed !== 0 ? fixed : r.u32(stsz.start + 12 + i * 4));

  // Offsets: chunks (stco / co64), and how many samples each holds (stsc).
  const stco = r.child(stbl, "stco"), co64 = r.child(stbl, "co64");
  const chunkBox = stco ?? co64;
  if (!chunkBox) throw new Mp4Error("No chunk offsets (stco or co64).");
  const chunks = entries(r, chunkBox, chunkBox.start + 4, stco ? 4 : 8);
  const chunkOffset = (c: number) => (stco ? r.u32(chunkBox.start + 8 + c * 4) : r.u64(chunkBox.start + 8 + c * 8));
  const stsc = r.need(stbl, "stsc");
  const runs = entries(r, stsc, stsc.start + 4, 12);
  const offsets: Array<number> = [];
  for (let k = 0; k < runs; k++) {
    const firstChunk = r.u32(stsc.start + 8 + k * 12) - 1;
    const perChunk = r.u32(stsc.start + 12 + k * 12);
    const nextFirst = k + 1 < runs ? r.u32(stsc.start + 8 + (k + 1) * 12) - 1 : chunks;
    for (let c = firstChunk; c < nextFirst && c < chunks; c++) {
      let at = chunkOffset(c);
      for (let s = 0; s < perChunk && offsets.length < count; s++) {
        offsets.push(at);
        at += sizeOf(offsets.length - 1);
      }
    }
  }
  if (offsets.length !== count) throw new Mp4Error(`The chunk table places ${offsets.length} of ${count} samples.`);

  // Times: durations (stts), composition offsets (ctts), keyframes (stss; none means all are).
  const stts = r.need(stbl, "stts");
  const durations: Array<number> = [];
  for (let k = 0, n = entries(r, stts, stts.start + 4, 8); k < n; k++) {
    const times = r.u32(stts.start + 8 + k * 8), delta = r.u32(stts.start + 12 + k * 8);
    for (let j = 0; j < times && durations.length < count; j++) durations.push(delta);
  }
  const ctts = r.child(stbl, "ctts");
  const shifts: Array<number> = [];
  if (ctts) {
    const signed = r.u8(ctts.start) === 1;
    for (let k = 0, n = entries(r, ctts, ctts.start + 4, 8); k < n; k++) {
      const times = r.u32(ctts.start + 8 + k * 8), shift = signed ? r.i32(ctts.start + 12 + k * 8) : r.u32(ctts.start + 12 + k * 8);
      for (let j = 0; j < times && shifts.length < count; j++) shifts.push(shift);
    }
  }
  const stss = r.child(stbl, "stss");
  const keys = new Set<number>();
  if (stss) for (let k = 0, n = entries(r, stss, stss.start + 4, 4); k < n; k++) keys.add(r.u32(stss.start + 8 + k * 4) - 1);

  const samples: Array<Mp4Sample> = [];
  let dts = 0;
  for (let i = 0; i < count; i++) {
    const offset = offsets[i] ?? 0, size = sizeOf(i), duration = durations[i] ?? durations[durations.length - 1] ?? 0;
    if (offset + size > r.bytes.length) throw new Mp4Error(`Sample ${i} lies past the end of the file.`);
    samples.push({ offset, size, dts, cts: dts + (shifts[i] ?? 0), duration, key: stss ? keys.has(i) : true });
    dts += duration;
  }
  return { codec, description, width, height, timescale, samples };
}

/** A sample's bytes. */
export const sampleData = (file: Uint8Array, sample: Mp4Sample): Uint8Array => file.subarray(sample.offset, sample.offset + sample.size);
