import { exp, PI, pow, sin } from "@tongue-core/film/model";
import type { PcmAudio } from "../assets/codecs/types.ts";
import type { SoundEvent } from "../evaluate/evaluate.ts";

// The soundtrack: every audio clip on the film's audio tracks (narration, music, effects), plus
// sounds synthesized from what happens on screen (a key click for each typed character, a mouse
// click for each Pointer.Click), generated from seeded noise. Only + − × ÷ and our own math, so
// the mix is the same on every machine.

export const SAMPLE_RATE = 48000;

/** Small deterministic PRNG (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A two-pole band-pass (RBJ cookbook, constant peak gain). */
function bandpass(input: Float32Array, center: number, q: number): Float32Array {
  const w = (2 * PI * center) / SAMPLE_RATE;
  const alpha = sin(w) / (2 * q);
  const cosw = sin(w + PI / 2);
  const a0 = 1 + alpha;
  const b0 = alpha / a0, b2 = -alpha / a0, a1 = (-2 * cosw) / a0, a2 = (1 - alpha) / a0;
  const out = new Float32Array(input.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i] ?? 0;
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  return out;
}

/** Noise shaped by a fast attack and exponential decay. */
function burst(rand: () => number, seconds: number, decay: number): Float32Array {
  const n = Math.round(seconds * SAMPLE_RATE);
  const out = new Float32Array(n);
  const k = exp(-1 / (decay * SAMPLE_RATE));
  let env = 1;
  for (let i = 0; i < n; i++) {
    const attack = Math.min(1, i / (0.0006 * SAMPLE_RATE));
    out[i] = (rand() * 2 - 1) * env * attack;
    env *= k;
  }
  return out;
}

function tone(freq: number, seconds: number, decay: number): Float32Array {
  const n = Math.round(seconds * SAMPLE_RATE);
  const out = new Float32Array(n);
  const k = exp(-1 / (decay * SAMPLE_RATE));
  let env = 1;
  for (let i = 0; i < n; i++) {
    out[i] = sin((2 * PI * freq * i) / SAMPLE_RATE) * env;
    env *= k;
  }
  return out;
}

const add = (into: Float32Array, src: Float32Array, at: number, gain: number) => {
  for (let i = 0; i < src.length; i++) {
    const j = at + i;
    if (j < 0 || j >= into.length) continue;
    into[j] = (into[j] ?? 0) + (src[i] ?? 0) * gain;
  }
};

/** A soft, close keyboard click: a filtered tick plus a little body. */
function key(seed: number): Float32Array {
  const rand = random(seed * 7919 + 17);
  const out = new Float32Array(Math.round(0.06 * SAMPLE_RATE));
  add(out, bandpass(burst(rand, 0.05, 0.006), 2400 + rand() * 1600, 1.4), 0, 0.9);
  add(out, tone(150 + rand() * 60, 0.05, 0.01), 0, 0.12);
  // Release of the key, a few milliseconds later and quieter.
  add(out, bandpass(burst(rand, 0.03, 0.004), 3200 + rand() * 1200, 2), Math.round((0.028 + rand() * 0.01) * SAMPLE_RATE), 0.35);
  return out;
}

/** A trackpad/mouse click: two crisp ticks (press and release). */
function click(seed: number): Float32Array {
  const rand = random(seed * 104729 + 3);
  const out = new Float32Array(Math.round(0.12 * SAMPLE_RATE));
  add(out, bandpass(burst(rand, 0.03, 0.0025), 4200, 1.2), 0, 1);
  add(out, bandpass(burst(rand, 0.03, 0.004), 1300, 1.5), 0, 0.5);
  add(out, bandpass(burst(rand, 0.03, 0.0022), 3600, 1.2), Math.round(0.07 * SAMPLE_RATE), 0.55);
  return out;
}

/** One audio clip as the mixer plays it. */
export interface ClipAudio {
  readonly pcm: PcmAudio;
  /** Film frames the clip plays over: [start, end). */
  readonly start: number;
  readonly end: number;
  /** Seconds into the file where it starts. */
  readonly in: number;
  /** 2 plays twice as fast (pitch kept); 0.5 half as fast. */
  readonly speed: number;
  /** Decibels. */
  readonly gain: number;
  /** Frames. */
  readonly fadeIn: number;
  readonly fadeOut: number;
}

export interface MixInput {
  /** Film length in frames. */
  readonly frames: number;
  readonly fps: number;
  readonly clips: ReadonlyArray<ClipAudio>;
  /** Keys and clicks, in film frames. */
  readonly sounds: ReadonlyArray<SoundEvent>;
}

/** A channel of the file between two times, at 48 kHz (linear resampling). */
function channelAt(pcm: PcmAudio, channel: number, fromSeconds: number, length: number): Float32Array {
  const out = new Float32Array(length);
  const src = pcm.channels[Math.min(channel, pcm.channels.length - 1)];
  if (!src) return out;
  const ratio = pcm.sampleRate / SAMPLE_RATE;
  const offset = fromSeconds * pcm.sampleRate;
  const windowOffset = pcm.offset ?? 0;
  for (let i = 0; i < length; i++) {
    const pos = offset + i * ratio;
    const index = Math.floor(pos), j = index - windowOffset, f = pos - index;
    out[i] = (src[j] ?? 0) * (1 - f) + (src[j + 1] ?? 0) * f;
  }
  return out;
}

const WINDOW = 1024;
const HOP = WINDOW / 2;
const SEEK = 192;
const hann = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * sin((2 * PI * i) / WINDOW + PI / 2));

/** Waveform-similarity overlap-add: stretches channels to `length` samples without changing
 *  their pitch. Every channel uses the same grain positions (picked on their sum), so stereo
 *  stays aligned. */
function stretch(channels: ReadonlyArray<Float32Array>, length: number): ReadonlyArray<Float32Array> {
  const input = channels[0];
  if (!input || input.length === 0) return channels.map(() => new Float32Array(length));
  const mono = new Float32Array(input.length);
  for (const c of channels) for (let i = 0; i < mono.length; i++) mono[i] = (mono[i] ?? 0) + (c[i] ?? 0);
  const ratio = input.length / Math.max(1, length);
  const outs = channels.map(() => new Float32Array(length + WINDOW));
  const norm = new Float32Array(length + WINDOW);
  let previous = 0;
  for (let at = 0; at < length; at += HOP) {
    const nominal = Math.round(at * ratio);
    let best = Math.min(nominal, Math.max(0, input.length - WINDOW));
    if (at > 0) {
      // Pick the grain near its nominal place that best continues the previous one.
      const natural = previous + HOP;
      let score = -Infinity;
      for (let d = -SEEK; d <= SEEK; d += 2) {
        const candidate = nominal + d;
        if (candidate < 0 || candidate + WINDOW > input.length || natural + HOP > input.length) continue;
        let sum = 0;
        for (let i = 0; i < HOP; i += 2) sum += (mono[natural + i] ?? 0) * (mono[candidate + i] ?? 0);
        if (sum > score) { score = sum; best = candidate; }
      }
    }
    for (let i = 0; i < WINDOW; i++) {
      const w = hann[i] ?? 0;
      norm[at + i] = (norm[at + i] ?? 0) + w;
      channels.forEach((c, k) => {
        const o = outs[k];
        if (o) o[at + i] = (o[at + i] ?? 0) + (c[best + i] ?? 0) * w;
      });
    }
    previous = best;
  }
  return outs.map((o) => {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const n = norm[i] ?? 0;
      out[i] = n > 1e-3 ? (o[i] ?? 0) / n : 0;
    }
    return out;
  });
}

/** `count` of a clip's samples from `offset` (both in output samples, from the clip's start),
 *  stereo, with trim, speed, gain and fades applied. */
function renderClipPart(clip: ClipAudio, fps: number, offset: number, count: number): ReadonlyArray<Float32Array> {
  const length = Math.max(0, Math.round(((clip.end - clip.start) / fps) * SAMPLE_RATE));
  const channels = clip.pcm.channels.length >= 2 ? [0, 1] : [0, 0];
  let played: ReadonlyArray<Float32Array>;
  if (clip.speed === 1) {
    played = channels.map((c) => channelAt(clip.pcm, c, clip.in + offset / SAMPLE_RATE, count));
  } else {
    // Stretched from a little before the part to a little after it, then cut to the part.
    const a = Math.max(0, offset - STRETCH_PAD), b = Math.min(length, offset + count + STRETCH_PAD);
    const source = channels.map((c) => channelAt(clip.pcm, c, clip.in + (a * clip.speed) / SAMPLE_RATE, Math.round((b - a) * clip.speed)));
    played = stretch(source, b - a).map((c) => c.slice(offset - a, offset - a + count));
  }
  const gain = pow(10, clip.gain / 20);
  const fadeIn = (clip.fadeIn / fps) * SAMPLE_RATE, fadeOut = (clip.fadeOut / fps) * SAMPLE_RATE;
  return played.map((c) => {
    const out = new Float32Array(count);
    for (let k = 0; k < count; k++) {
      const i = offset + k;
      const up = fadeIn > 0 ? Math.min(1, i / fadeIn) : 1;
      const down = fadeOut > 0 ? Math.min(1, (length - i) / fadeOut) : 1;
      out[k] = (c[k] ?? 0) * gain * up * down;
    }
    return out;
  });
}

/** The longest key or click, in seconds: a window of the mix needs the sounds that start this long
 *  before it. */
export const SOUND_SECONDS = 0.12;

/** A sound's seed: from when it happens, so the same key click sounds the same in any window of
 *  the film (and in the whole of it). */
const seedOf = (s: SoundEvent): number => Math.round(s.at * 1000);

/** A smooth limiter: unity below 0.85, approaching 0.98 above it. Per sample, so a window of the
 *  mix is exactly that part of the whole. */
function limit(bus: Float32Array): Float32Array {
  const out = new Float32Array(bus.length);
  for (let i = 0; i < bus.length; i++) {
    const v = bus[i] ?? 0;
    const a = Math.abs(v);
    out[i] = a <= 0.85 ? v : Math.sign(v) * (0.85 + 0.13 * (1 - exp(-(a - 0.85) / 0.13)));
  }
  return out;
}

/** Mixes the soundtrack to stereo at 48 kHz: every audio clip, plus the keys and clicks the scenes
 *  ask for, through a gentle peak limiter. */
export function mix({ frames, fps, clips, sounds }: MixInput): PcmAudio {
  return mixWindow({ fps, clips, sounds, from: 0, to: frames });
}

export interface WindowInput {
  readonly fps: number;
  readonly clips: ReadonlyArray<ClipAudio>;
  /** Keys and clicks, in film frames (collectSounds over the window, and a little before it). */
  readonly sounds: ReadonlyArray<SoundEvent>;
  /** Film frames [from, to). */
  readonly from: number;
  readonly to: number;
}

/** Samples on either side of a window that a stretched clip is rendered with, so its grains settle
 *  before the part that is kept. */
const STRETCH_PAD = 4 * WINDOW;

/** The part of the soundtrack between two frames: what a player mixes a few seconds at a time, so
 *  an hour-long film never needs its whole soundtrack in memory. Exactly that part of `mix`, except
 *  where a clip changes speed (time-stretching is padded, not continued from the window before). */
export function mixWindow(input: WindowInput): PcmAudio {
  return limitAudio(busWindow(input));
}

/** The peak limiter the soundtrack ends with, on audio summed some other way (stems mixed
 *  separately, then added together). Per sample, so `limitAudio(busWindow(x))` is `mixWindow(x)`. */
export function limitAudio(audio: PcmAudio): PcmAudio {
  return { sampleRate: audio.sampleRate, channels: audio.channels.map(limit) };
}

/** What `mixWindow` sums before it limits: the clips and sounds between two frames, stereo at
 *  48 kHz, unlimited. A stem (some of a film's clips, mixed on their own) is this over those clips. */
export function busWindow({ fps, clips, sounds, from, to }: WindowInput): PcmAudio {
  const start = Math.round((from / fps) * SAMPLE_RATE);
  const length = Math.max(0, Math.ceil((to / fps) * SAMPLE_RATE) - start);
  const left = new Float32Array(length), right = new Float32Array(length);
  for (const clip of clips) {
    const clipStart = Math.round((clip.start / fps) * SAMPLE_RATE);
    const clipLength = Math.max(0, Math.round(((clip.end - clip.start) / fps) * SAMPLE_RATE));
    const a = Math.max(start, clipStart), b = Math.min(start + length, clipStart + clipLength);
    if (b <= a) continue;
    const [l, r] = renderClipPart(clip, fps, a - clipStart, b - a);
    if (l) add(left, l, a - start, 1);
    if (r) add(right, r, a - start, 1);
  }
  for (const s of sounds) {
    const at = Math.round((s.at / fps) * SAMPLE_RATE) - start;
    // Keys sit about 18 dB under a voice, clicks about 11 dB: present, never in the way.
    const sound = s.kind === "key" ? key(seedOf(s)) : click(seedOf(s));
    if (at >= length || at + sound.length <= 0) continue;
    const gain = s.kind === "key" ? 0.135 : 0.28;
    add(left, sound, at, gain);
    add(right, sound, at, gain);
  }
  return { sampleRate: SAMPLE_RATE, channels: [left, right] };
}
