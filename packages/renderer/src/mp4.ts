// Standalone packaging worker for constant-rate, non-reordered access units and 48 kHz AAC-LC.
// The parent scopes the job directory. Only one packet per stream and the sample tables stay in RAM.
import { openSync, closeSync, readSync, fstatSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { Effect, Schema } from "effect";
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
const table = (v: number[]) => {
  const b = zero(4 * v.length);
  v.forEach((n, i) => b.writeUInt32BE(n, i * 4));
  return b;
};
const words = (...v: number[]) => table(v);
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

// AMD Main can add whole coding units on either axis. Signal the visible rectangle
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

export const Movie = Schema.Struct({
  video: Schema.Array(Schema.String), audio: Schema.NullOr(Schema.String),
  width: Schema.Int, height: Schema.Int, fps: Schema.Int, frames: Schema.Int,
  codec: Schema.Literals(["h264", "hevc"]),
});
export type Movie = typeof Movie.Type;

function read(fd: number, size: number) {
  const bytes = Buffer.allocUnsafe(size);
  for (let n = 0; n < size;) {
    const count = readSync(fd, bytes, n, size - n, null);
    assert(count > 0, "truncated access unit");
    n += count;
  }
  return bytes;
}

function video(paths: readonly string[], hevc: boolean, w: number, h: number, emit: (data: Buffer) => void) {
  const sets = new Map<number, Buffer>(),
    keys: number[] = [];
  let count = 0;
  const start = bytes(0, 0, 1);
  for (const path of paths) {
    const fd = openSync(path, "r");
    const length = fstatSync(fd).size;
    assert(length > 0);
    for (let i = 0; i < length;) {
      const header = read(fd, 5);
      const n = header.readUInt32BE(0), key = header.readUInt8(4);
      assert(n && n <= 32 * 1024 * 1024 && i + 5 + n <= length, "invalid video packet");
      assert(key <= 1 && (i > 0 || key === 1), "missing initial key");
      const packet = read(fd, n);
      if (key) keys.push(count + 1);
      i += 5 + n;
      let picture = false, randomAccess = false;
      const data: Buffer[] = [];
      let off = packet.indexOf(start);
      assert(off === 0 || (off === 1 && packet[0] === 0), "expected Annex B");
      while (off >= 0) {
        const begin: number = off + 3;
        off = packet.indexOf(start, begin);
        let end = off < 0 ? packet.length : off;
        while (end > begin && !packet[end - 1]) end--;
        assert(end > begin);
        const nal = packet.subarray(begin, end);
        const type = hevc ? (nal.readUInt8(0) >> 1) & 63 : nal.readUInt8(0) & 31;
        assert(data.length <= 8192, "too many NAL units");
        if (hevc ? type <= 31 : type === 1 || type === 5) picture = true;
        if (hevc ? type >= 16 && type <= 21 : type === 5) randomAccess = true;
        if (hevc ? type >= 32 && type <= 34 : type === 7 || type === 8) {
          const seen = sets.get(type);
          assert(!seen || seen.equals(nal), "encoder configuration changed");
          assert(nal.length <= 65535);
          if (!seen) sets.set(type, Buffer.from(nal));
        } else data.push(words(nal.length), nal);
      }
      assert(picture && randomAccess === Boolean(key), "key flag disagrees with picture");
      emit(Buffer.concat(data));
      count++;
    }
    closeSync(fd);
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
  return { entry, keys };
}
function audio(fd: number) {
  const b = read(fd, 14);
  const delay = b.readUInt32BE(0),
    length = b.readUInt32BE(4),
    size = b.readUInt32BE(8);
  assert(size === 2 && b.readUInt16BE(12) === 0x1190, "expected AAC-LC 48k stereo");
  const packets = Math.ceil((delay + length) / 1024);
  assert(delay <= 8192 && length > 0);
  const desc = (tag: number, data: Buffer) => cat(bytes(tag, data.length), data);
  const avg = Math.round(((fstatSync(fd).size - 14 - 4 * packets) * 8 * rate) / (length + delay));
  const decoder = desc(
    4,
    cat(bytes(64, 21, 0, 32, 0), words(Math.max(avg, 512000), avg), desc(5, b.subarray(12, 12 + size))),
  );
  const esds = full("esds", 0, desc(3, cat(bytes(0, 2, 0), decoder, desc(6, bytes(2)))));
  const entry = box("mp4a", zero(6), u16(1), zero(8), u16(2), u16(16), words(0, rate * 65536), esds);
  return { entry, delay, length, packets };
}

function offsets(values: number[], base: number) {
  const buf = zero(8 * values.length);
  values.forEach((n, i) => buf.writeBigUInt64BE(BigInt(n + base), i * 8));
  return buf;
}

function writeMp4(movie: Movie, path: string) {
  const { width: w, height: h, fps, frames } = movie;
  assert(w > 0 && h > 0 && !(w % 2 || h % 2) && w <= 8192 && h <= 8192);
  assert(frames > 0 && fps > 0 && fps <= 120 && frames <= fps * 7200);
  assert(movie.video.length && movie.video.length <= 4096);
  const hevc = movie.codec === "hevc";
  const tick = rate / fps, duration = frames * tick;
  assert(Number.isInteger(tick), "frame rate must divide the audio clock");
  const sound = movie.audio === null ? null : openSync(movie.audio, "r");
  const a = sound === null ? { length: duration, packets: 0, delay: 0, entry: zero(0) } : audio(sound);
  assert.equal(a.length, duration);
  assert(frames + a.packets <= 1_000_000, "sample budget exceeded");
  const temporary = openSync(path + ".mdat", "wx+");
  const sizes = { video: Array<number>(), audio: Array<number>() };
  const positions = { video: Array<number>(), audio: Array<number>() };
  let pos = 0;
  function packet(stream: "audio" | "video", data: Buffer) {
    positions[stream].push(pos);
    sizes[stream].push(data.length);
    pos += data.length;
    assert(pos <= 2 ** 40, "movie exceeds the output limit");
    writeFileSync(temporary, data);
  }
  function interleave(before: number) {
    if (sound === null) return;
    while (sizes.audio.length < a.packets && sizes.audio.length * 1024 - a.delay < before) {
      const n = read(sound, 4).readUInt32BE(0);
      assert(n > 0 && n <= 8192, "invalid AAC access unit");
      packet("audio", read(sound, n));
    }
  }
  const v = video(movie.video, hevc, w, h, data => {
    assert(sizes.video.length < frames, "too many pictures");
    interleave(sizes.video.length * tick);
    packet("video", data);
  });
  assert.equal(sizes.video.length, frames);
  interleave(Infinity);
  if (sound !== null) {
    assert.equal(readSync(sound, zero(1), 0, 1, null), 0, "trailing audio data");
    closeSync(sound);
  }
  const track = (visual: boolean, base: number) => {
    const { entry } = visual ? v : a;
    const stream = visual ? "video" : "audio";
    const samples = sizes[stream];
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
      visual ? full("stss", 0, words(v.keys.length), table(v.keys)) : zero(0),
      full("stsc", 0, words(1, 1, 1, 1)),
      full("stsz", 0, words(0, n), table(samples)),
      full("co64", 0, words(n), offsets(positions[stream], base)),
    );
    const minf = box("minf", visual ? full("vmhd", 1, zero(8)) : full("smhd", 0, zero(4)), dinf, stbl);
    return box("trak", tkhd, edit, box("mdia", mdhd, hdlr, minf));
  };
  const ftyp = box("ftyp", text("isom"), words(512), text(hevc ? "isomiso6hvc1mp41" : "isomiso2avc1mp41"));
  const mvhd = full("mvhd", 0, words(0, 0, rate, duration, 65536, 0x01000000, 0, 0), matrix, zero(24), words(3));
  const moov = (base: number) => box("moov", mvhd, track(true, base), sound === null ? zero(0) : track(false, base));
  const header = cat(words(1), text("mdat"), zero(8));
  header.writeBigUInt64BE(BigInt(pos + 16), 8);
  const base = ftyp.length + moov(0).length + header.length;
  const file = openSync(path, "wx");
  writeFileSync(file, cat(ftyp, moov(base), header));
  const chunk = zero(1024 * 1024);
  for (let i = 0; i < pos;) {
    const n = readSync(temporary, chunk, 0, Math.min(pos - i, chunk.length), i);
    assert(n > 0, "short read from interleaved data");
    writeFileSync(file, chunk.subarray(0, n));
    i += n;
  }
  closeSync(temporary);
  closeSync(file);
  unlinkSync(path + ".mdat");
}

// One process packages the entire proxy, one independently seekable segment at a time.
const ProxyBatch = Schema.Struct({
  input: Schema.String, fps: Schema.optional(Schema.Int), frames: Schema.Int, segment: Schema.Int, width: Schema.Int, height: Schema.Int,
});
export type ProxyBatch = typeof ProxyBatch.Type;
export const segmentName = (index: number) => String(index).padStart(5, "0");

function writeProxy(batch: ProxyBatch, dir: string) {
  const { input, frames, segment, width, height, fps = 30 } = batch;
  assert(frames > 0 && frames <= fps * 7200 && segment > 0);
  for (let i = 0; i * segment < frames; i++) {
    const stem = segmentName(i);
    writeMp4({ video: [join(input, stem + ".bin")], audio: null, width, height, fps,
      frames: Math.min(frames - i * segment, segment), codec: "h264" }, join(dir, stem + ".mp4"));
  }
}

if (import.meta.main) {
  const [spec, path, mode] = process.argv.slice(2);
  if (!path) throw new Error("Missing packaging destination");
  const job = mode === "proxy"
    ? Schema.decodeUnknownEffect(Schema.fromJsonString(ProxyBatch))(spec).pipe(
        Effect.flatMap(batch => Effect.try(() => writeProxy(batch, path))))
    : Schema.decodeUnknownEffect(Schema.fromJsonString(Movie))(spec).pipe(
        Effect.flatMap(movie => Effect.try(() => writeMp4(movie, path))));
  await Effect.runPromise(job);
}
