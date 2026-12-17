// Lab ISO BMFF writer for constant-rate, non-reordered VAAPI frames and 48 kHz AAC-LC.
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const cat = (...items: Buffer[]) => Buffer.concat(items);
const bytes = (...v: number[]) => Buffer.from(v);
const zero = (n: number) => Buffer.alloc(n);
const text = (s: string) => Buffer.from(s, "ascii");
const u16 = (v: number) => {
  const b = zero(2);
  b.writeUInt16BE(v);
  return b;
};
const words = (...v: number[]) => {
  const b = zero(4 * v.length);
  v.forEach((n, i) => b.writeUInt32BE(n, i * 4));
  return b;
};
const box = (type: string, ...data: Buffer[]) =>
  cat(words(8 + data.reduce((n, b) => n + b.length, 0)), text(type), ...data);
const full = (type: string, flags: number, ...data: Buffer[]) => box(type, words(flags), ...data);
const matrix = words(65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824);
const rate = 48000;

function rbsp(nal: Buffer) {
  const result: number[] = [];
  for (let i = 2; i < nal.length; i++) {
    if (i >= 4 && nal[i] === 3 && !nal[i - 1] && !nal[i - 2]) continue;
    result.push(nal.readUInt8(i));
  }
  return Buffer.from(result);
}

// AMD Main profile can signal 1088 coded lines. Signal the visible rectangle
// in chroma units, preserving the remaining SPS fields and its stop bit.
function crop(sps: Buffer, w: number, h: number) {
  const data = rbsp(sps);
  assert((data.readUInt8(0) & 14) === 0, "requires single HEVC sublayer");
  let bits = [...data].map((b) => b.toString(2).padStart(8, "0")).join("");
  let pos = 104;
  const ue = () => {
    const start = bits.indexOf("1", pos);
    assert(start >= pos && start - pos < 31);
    pos = start + 1 + (start - pos);
    return parseInt(bits.slice(start, pos), 2) - 1;
  };
  ue();
  assert.equal(ue(), 1);
  const dx = (ue() - w) / 2,
    dy = (ue() - h) / 2;
  assert(Number.isInteger(dx) && Number.isInteger(dy) && dx >= 0 && dy >= 0);
  const at = pos;
  if (bits[pos++] === "1") for (let i = 0; i < 4; i++) ue();
  const code = (n: number) => {
    const s = (n + 1).toString(2);
    return "0".repeat(s.length - 1) + s;
  };
  bits = (bits.slice(0, at) + (dx || dy ? "1" + [0, dx, 0, dy].map(code).join("") : "0") + bits.slice(pos)).replace(
    /0+$/,
    "",
  );
  bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, "0");
  const out = [sps.readUInt8(0), sps.readUInt8(1)];
  for (let i = 0; i < bits.length; i += 8) {
    const b = parseInt(bits.slice(i, i + 8), 2);
    if (b <= 3 && !out.at(-1) && !out.at(-2)) out.push(3);
    out.push(b);
  }
  return Buffer.from(out);
}

function video(paths: (string | Buffer)[], hevc: boolean, w: number, h: number) {
  const sets = new Map<number, Buffer>(),
    keys: number[] = [],
    samples: Buffer[] = [];
  const start = bytes(0, 0, 1);
  for (const path of paths) {
    const buf = typeof path === "string" ? readFileSync(path) : path;
    for (let i = 0; i < buf.length;) {
      const n = buf.readUInt32BE(i),
        key = buf.readUInt8(i + 4);
      assert(n && i + 5 + n <= buf.length && (i > 0 || key === 1), "invalid video packet or missing initial key");
      const packet = buf.subarray(i + 5, i + 5 + n);
      if (key) keys.push(samples.length + 1);
      i += 5 + n;
      const data: Buffer[] = [];
      let off = packet.indexOf(start);
      assert(off === 0 || off === 1, "expected Annex B");
      while (off >= 0) {
        const begin: number = off + 3;
        off = packet.indexOf(start, begin);
        let end = off < 0 ? packet.length : off;
        while (end > begin && !packet[end - 1]) end--;
        assert(end > begin);
        const nal = packet.subarray(begin, end);
        const type = hevc ? (nal.readUInt8(0) >> 1) & 63 : nal.readUInt8(0) & 31;
        if (hevc ? type >= 32 && type <= 34 : type === 7 || type === 8) {
          const seen = sets.get(type);
          assert(!seen || seen.equals(nal), "encoder configuration changed");
          sets.set(type, nal);
        } else data.push(words(nal.length), nal);
      }
      assert(data.length > 0);
      samples.push(Buffer.concat(data));
    }
  }
  const get = (type: number) => {
    const b = sets.get(type);
    assert(b, "missing parameter set " + type);
    return b;
  };
  const param = (b: Buffer) => cat(u16(b.length), b);
  let config: Buffer;
  if (hevc) {
    const sps = crop(get(33), w, h);
    config = box(
      "hvcC",
      bytes(1),
      rbsp(sps).subarray(1, 13),
      bytes(240, 0, 252, 253, 248, 248, 0, 0, 15, 3),
      ...[get(32), sps, get(34)].map((nal, i) => cat(bytes(160 + i, 0, 1), param(nal))),
    );
  } else {
    const sps = get(7);
    config = box(
      "avcC",
      bytes(1),
      sps.subarray(1, 4),
      bytes(255, 225),
      param(sps),
      bytes(1),
      param(get(8)),
      bytes(253, 248, 248, 0),
    );
  }
  const entry = box(
    hevc ? "hvc1" : "avc1",
    zero(6),
    u16(1),
    zero(16),
    u16(w),
    u16(h),
    words(72 * 65536, 72 * 65536, 0),
    u16(1),
    zero(32),
    u16(24),
    u16(65535),
    config,
    box("colr", text("nclx"), u16(1), u16(1), u16(1), bytes(0)),
  );
  return { samples, entry, keys };
}
function audio(path: string | Buffer) {
  const b = typeof path === "string" ? readFileSync(path) : path;
  const delay = b.readUInt32BE(0),
    length = b.readUInt32BE(4),
    size = b.readUInt32BE(8);
  assert(size === 2 && b.readUInt16BE(12) === 0x1190, "expected AAC-LC 48k stereo");
  const samples: Buffer[] = [];
  for (let i = 12 + size; i < b.length;) {
    const n = b.readUInt32BE(i);
    assert(n > 0 && i + 4 + n <= b.length);
    samples.push(b.subarray(i + 4, i + 4 + n));
    i += 4 + n;
  }
  assert.equal(samples.length, Math.ceil((delay + length) / 1024));
  const desc = (tag: number, data: Buffer) => cat(bytes(tag, data.length), data);
  const avg = Math.round((samples.reduce((n, p) => n + p.length, 0) * 8 * rate) / (length + delay));
  const decoder = desc(
    4,
    cat(bytes(64, 21, 0, 32, 0), words(Math.max(avg, 512000), avg), desc(5, b.subarray(12, 12 + size))),
  );
  const esds = full("esds", 0, desc(3, cat(bytes(0, 2, 0), decoder, desc(6, bytes(2)))));
  const entry = box("mp4a", zero(6), u16(1), zero(8), u16(2), u16(16), words(0, rate * 65536), esds);
  return { samples, entry, delay, length };
}
export function writeMp4(
  paths: (string | Buffer)[],
  sound: string | Buffer | null,
  path: string,
  w: number,
  h: number,
  fps: number,
  frames: number,
  hevc: boolean,
) {
  const v = video(paths, hevc, w, h);
  const tick = rate / fps,
    duration = frames * tick;
  assert(Number.isInteger(tick) && duration > 0);
  assert.equal(v.samples.length, frames);
  const a = sound === null ? { samples: [] as Buffer[], entry: zero(0), delay: 0, length: duration } : audio(sound);
  assert.equal(a.length, duration);
  const offsets = [[] as number[], [] as number[]] as const;
  const data: Buffer[] = [];
  let pos = 0;
  for (let i = 0, j = 0; i < frames || j < a.samples.length;) {
    const visual = j === a.samples.length || (i < frames && i * tick <= j * 1024 - a.delay);
    const p = visual ? v.samples[i++] : a.samples[j++];
    assert(p);
    offsets[visual ? 0 : 1].push(pos);
    pos += p.length;
    data.push(p);
  }
  const track = (visual: boolean, base: number) => {
    const { samples, entry } = visual ? v : a;
    const skip = visual ? 0 : a.delay,
      dt = visual ? tick : 1024,
      n = samples.length;
    const last = duration + skip - (n - 1) * dt;
    assert(last > 0 && last <= dt);
    const tkhd = full(
      "tkhd",
      7,
      words(0, 0, visual ? 1 : 2, 0, duration, 0, 0, 0, visual ? 0 : 0x01000000),
      matrix,
      words(visual ? w * 65536 : 0, visual ? h * 65536 : 0),
    );
    const edit = skip ? box("edts", full("elst", 0, words(1, duration, skip, 65536))) : zero(0);
    const mdhd = full("mdhd", 0, words(0, 0, rate, duration + skip), u16(0x55c4), u16(0));
    const hdlr = full("hdlr", 0, zero(4), text(visual ? "vide" : "soun"), zero(12), text("Tongue\0"));
    const dinf = box("dinf", full("dref", 0, words(1), full("url ", 1)));
    const stbl = box(
      "stbl",
      full("stsd", 0, words(1), entry),
      full("stts", 0, last === dt ? words(1, n, dt) : words(2, n - 1, dt, 1, last)),
      visual ? full("stss", 0, words(v.keys.length, ...v.keys)) : zero(0),
      full("stsc", 0, words(1, 1, 1, 1)),
      full("stsz", 0, words(0, n, ...samples.map((s) => s.length))),
      full("stco", 0, words(n, ...offsets[visual ? 0 : 1].map((x) => x + base))),
    );
    const minf = box("minf", visual ? full("vmhd", 1, zero(8)) : full("smhd", 0, zero(4)), dinf, stbl);
    return box("trak", tkhd, edit, box("mdia", mdhd, hdlr, minf));
  };
  const ftyp = box("ftyp", text("isom"), words(512), text(hevc ? "isomiso6hvc1mp41" : "isomiso2avc1mp41"));
  const mvhd = full("mvhd", 0, words(0, 0, rate, duration, 65536, 0x01000000, 0, 0), matrix, zero(24), words(3));
  const moov = (base: number) => box("moov", mvhd, track(true, base), sound === null ? zero(0) : track(false, base));
  const base = ftyp.length + moov(0).length + 8;
  writeFileSync(path, Buffer.concat([ftyp, moov(base), words(8 + pos), text("mdat"), ...data]));
}
