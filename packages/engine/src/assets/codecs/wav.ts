// WAV (RIFF/WAVE) reading and writing. Reads integer PCM of 8/16/24/32 bits and 32/64-bit
// float, including WAVE_FORMAT_EXTENSIBLE; writes 16-bit PCM with TPDF dither from a seeded
// generator, so the same audio always produces the same file.
import { CodecError } from "./png.ts";
import type { PcmAudio } from "./types.ts";

const FORMAT_PCM = 1;
const FORMAT_FLOAT = 3;
const FORMAT_EXTENSIBLE = 0xfffe;

const fail = (message: string): never => {
  throw new CodecError("wav", message);
};

const tag = (bytes: Uint8Array, at: number) =>
  String.fromCharCode(bytes[at] ?? 0, bytes[at + 1] ?? 0, bytes[at + 2] ?? 0, bytes[at + 3] ?? 0);

export function readWav(bytes: Uint8Array): PcmAudio {
  if (bytes.length < 12 || tag(bytes, 0) !== "RIFF" || tag(bytes, 8) !== "WAVE") fail("not a RIFF/WAVE file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let format: { readonly code: number; readonly channels: number; readonly sampleRate: number; readonly bits: number; readonly blockAlign: number } | undefined;
  let data: { readonly start: number; readonly length: number } | undefined;

  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = tag(bytes, at);
    const size = view.getUint32(at + 4, true);
    const start = at + 8;
    // Streamed files may leave the size at 0xFFFFFFFF or past the end; clamp to what's there.
    const length = Math.min(size, bytes.length - start);
    if (id === "fmt ") {
      if (length < 16) fail("fmt chunk is too short");
      let code = view.getUint16(start, true);
      const channels = view.getUint16(start + 2, true);
      const sampleRate = view.getUint32(start + 4, true);
      const blockAlign = view.getUint16(start + 12, true);
      const bits = view.getUint16(start + 14, true);
      if (code === FORMAT_EXTENSIBLE) {
        if (length < 40) fail("extensible fmt chunk is too short");
        code = view.getUint16(start + 24, true); // first two bytes of the SubFormat GUID
      }
      if (channels === 0 || sampleRate === 0) fail("no channels or no sample rate");
      format = { code, channels, sampleRate, bits, blockAlign };
    } else if (id === "data") {
      data = { start, length };
    }
    at = start + size + (size & 1); // chunks are padded to even sizes
    if (size === 0xffffffff) break;
  }
  if (format === undefined) return fail("missing fmt chunk");
  if (data === undefined) return fail("missing data chunk");

  const { code, channels, bits, sampleRate } = format;
  const bytesPerSample = bits / 8;
  if (!Number.isInteger(bytesPerSample) || format.blockAlign !== bytesPerSample * channels) fail(`unsupported sample layout (${bits} bits, block ${format.blockAlign})`);
  const read = sampleReader(view, code, bits);
  const frames = Math.floor(data.length / format.blockAlign);
  const planes = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let f = 0; f < frames; f++) {
    const base = data.start + f * format.blockAlign;
    for (let c = 0; c < channels; c++) {
      const plane = planes[c];
      if (plane !== undefined) plane[f] = read(base + c * bytesPerSample);
    }
  }
  return { sampleRate, channels: planes };
}

function sampleReader(view: DataView, code: number, bits: number): (at: number) => number {
  if (code === FORMAT_FLOAT) {
    if (bits === 32) return (at) => view.getFloat32(at, true);
    if (bits === 64) return (at) => view.getFloat64(at, true);
  } else if (code === FORMAT_PCM) {
    if (bits === 8) return (at) => (view.getUint8(at) - 128) / 128;
    if (bits === 16) return (at) => view.getInt16(at, true) / 32768;
    if (bits === 24) return (at) => (((view.getUint8(at + 2) << 24) | (view.getUint8(at + 1) << 16) | (view.getUint8(at) << 8)) >> 8) / 8388608;
    if (bits === 32) return (at) => view.getInt32(at, true) / 2147483648;
  }
  return fail(`unsupported format ${code} at ${bits} bits`);
}

// mulberry32: a small, well-mixed 32-bit generator. Seeded, so dither is reproducible.
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A WAV header for `frames` of `channels` samples of `bits` each, in the given format; the
 *  samples go after it, at byte 44. */
function header(audio: PcmAudio, format: number, bits: number): { readonly out: Uint8Array; readonly view: DataView; readonly frames: number } {
  const channels = audio.channels.length;
  const frames = audio.channels[0]?.length ?? 0;
  if (channels === 0) fail("no channels");
  if (audio.channels.some((c) => c.length !== frames)) fail("channels have different lengths");
  if (!Number.isInteger(audio.sampleRate) || audio.sampleRate <= 0) fail(`bad sample rate ${audio.sampleRate}`);
  const bytes = bits / 8;
  const dataLength = frames * channels * bytes;
  const out = new Uint8Array(44 + dataLength);
  const view = new DataView(out.buffer);
  out.set([0x52, 0x49, 0x46, 0x46]); // RIFF
  view.setUint32(4, 36 + dataLength, true);
  out.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8); // WAVEfmt␠
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * channels * bytes, true);
  view.setUint16(32, channels * bytes, true);
  view.setUint16(34, bits, true);
  out.set([0x64, 0x61, 0x74, 0x61], 36); // data
  view.setUint32(40, dataLength, true);
  return { out, view, frames };
}

/** 32-bit float WAV: every sample kept exactly as it is, with no dither and no clipping. For audio
 *  between steps (a stem on its way to a processor), where 16 bits would round it each time. */
export function writeFloatWav(audio: PcmAudio): Uint8Array {
  const { out, view, frames } = header(audio, FORMAT_FLOAT, 32);
  let at = 44;
  for (let f = 0; f < frames; f++) {
    for (const channel of audio.channels) {
      view.setFloat32(at, channel[f] ?? 0, true);
      at += 4;
    }
  }
  return out;
}

export function writeWav(audio: PcmAudio, seed = 0x5eed, startSample = 0): Uint8Array {
  const { view, out, frames } = header(audio, FORMAT_PCM, 16);

  // TPDF dither: the difference of two uniform variables spans ±1 LSB with a triangular
  // distribution, which decorrelates the rounding error from the signal.
  // Jump to the same dither sequence a complete mix uses at this sample.
  const next = random(seed + Math.imul(startSample * audio.channels.length * 2, 0x6d2b79f5));
  let at = 44;
  for (let f = 0; f < frames; f++) {
    for (const channel of audio.channels) {
      const value = Math.round((channel[f] ?? 0) * 32768 + next() - next());
      view.setInt16(at, value < -32768 ? -32768 : value > 32767 ? 32767 : value, true);
      at += 2;
    }
  }
  return out;
}
