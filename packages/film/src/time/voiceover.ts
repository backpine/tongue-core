import type { AudioAsset } from "../assets.ts";
import type { Cue } from "./at.ts";

// Narration, read from a transcript with word timings. A film's voiceover is cut into segments,
// one per scene that speaks; a segment's cues count from its own start, so the scene that receives
// it times everything in its own frames and doesn't care where its clip lands on the timeline.

export interface Word {
  readonly text: string;
  /** Lowercase letters and digits only, for matching. */
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

/** A run of words, e.g. the prompt the narrator reads out. */
export interface Span {
  readonly start: number;
  readonly end: number;
  readonly words: ReadonlyArray<Word>;
}

export class CueError extends Error {
  override readonly name = "CueError";
}

/** Word timings with lookups by text. A whole voiceover and a segment of it are both Cues. */
export interface Cues {
  /** The cue for a word or phrase spoken exactly once here. Missing or ambiguous text throws. */
  (query: string): Cue;
  /** Every occurrence of a word or phrase. */
  find(query: string): ReadonlyArray<Cue>;
  /** The words from the first match of `from` to the first match of `to` after it. */
  span(from: string, to: string): Span;
  readonly words: ReadonlyArray<Word>;
  readonly fps: number;
  /** Length in frames. */
  readonly frames: number;
}

export interface Voiceover extends Cues {
  readonly audio: AudioAsset;
  /** The part of the audio file the narration uses, in seconds. */
  readonly from: number;
  readonly to: number;
  /**
   * The words from `from` (the start of a phrase, or a frame) until `until` (the start of a later
   * phrase, or a frame), timed from the segment's start. Consecutive segments meet exactly:
   * `segment(undefined, "out of the box")`, then `segment("out of the box", "you can even")`.
   */
  segment(from?: string | number, until?: string | number): VoiceSegment;
}

export interface VoiceSegment extends Cues {
  readonly voice: Voiceover;
  /** Where the segment starts, in frames from the start of the voiceover. */
  readonly start: number;
}

export interface VoiceoverOptions {
  readonly audio: AudioAsset;
  /** The transcript JSON: `{ words: [{ text, start, end }] }`, times in seconds of the audio file. */
  readonly transcript: unknown;
  readonly fps: number;
  /** The part of the audio file to use, in seconds (default: all of it). */
  readonly from?: number;
  readonly to?: number;
  /** Corrections for words the transcriber got wrong: `{ "a segment": "Heysegment" }`. */
  readonly fix?: Readonly<Record<string, string>>;
}

export const normalize = (text: string): string => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
/** A phrase's words as match keys. Hyphens split words ("high-converting" is two spoken words). */
export const keysOf = (text: string): ReadonlyArray<string> => text.split(/[\s\-–—]+/).map(normalize).filter((k) => k.length > 0);

const cuesMade = new WeakSet<object>();
const voiceoversMade = new WeakSet<object>();
/** True for a voiceover or a segment of one. */
export const isCues = (v: unknown): v is Cues => typeof v === "function" && cuesMade.has(v);
export const isVoiceover = (v: unknown): v is Voiceover => typeof v === "function" && voiceoversMade.has(v);

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

function parseTranscript(transcript: unknown): ReadonlyArray<{ readonly text: string; readonly start: number; readonly end: number }> {
  if (!isRecord(transcript) || !Array.isArray(transcript["words"])) throw new CueError("The transcript must be an object with a `words` array.");
  const words: ReadonlyArray<unknown> = transcript["words"];
  return words.map((word, i) => {
    if (!isRecord(word)) throw new CueError(`Transcript word ${i} is not an object.`);
    const text = word["text"], start = word["start"], end = word["end"];
    if (typeof text !== "string" || typeof start !== "number" || typeof end !== "number") throw new CueError(`Transcript word ${i} needs text, start and end.`);
    return { text, start, end };
  });
}

/** Applies corrections: each phrase (a run of spoken words) becomes one word with the fixed text,
 *  keeping the punctuation that followed it. */
function applyFixes(words: ReadonlyArray<Word>, fix: Readonly<Record<string, string>>): ReadonlyArray<Word> {
  const rules = Object.entries(fix).map(([from, to]) => ({ keys: keysOf(from), to }));
  const out: Array<Word> = [];
  for (let i = 0; i < words.length; i++) {
    const rule = rules.find((r) => r.keys.length > 0 && r.keys.every((k, j) => words[i + j]?.key === k));
    const first = words[i];
    if (!first) continue;
    if (!rule) { out.push(first); continue; }
    const last = words[i + rule.keys.length - 1] ?? first;
    const trailing = /[^\p{L}\p{N}]*$/u.exec(last.text)?.[0] ?? "";
    out.push({ text: rule.to + trailing, key: normalize(rule.to), start: first.start, end: last.end });
    i += rule.keys.length - 1;
  }
  return out;
}

/** The lookups shared by voiceovers and segments, over words already timed in frames. */
function lookups(words: ReadonlyArray<Word>) {
  const find = (query: string): ReadonlyArray<Cue> => {
    const keys = keysOf(query);
    if (keys.length === 0) throw new CueError(`Empty cue "${query}".`);
    const found: Array<Cue> = [];
    for (let i = 0; i + keys.length <= words.length; i++) {
      if (!keys.every((k, j) => words[i + j]?.key === k)) continue;
      const first = words[i], last = words[i + keys.length - 1];
      if (first && last) found.push({ start: first.start, end: last.end, text: words.slice(i, i + keys.length).map((w) => w.text).join(" ") });
    }
    return found;
  };
  const around = (cue: Cue) => {
    const i = words.findIndex((w) => w.start === cue.start);
    return words.slice(Math.max(0, i - 3), i + 4).map((w) => w.text).join(" ");
  };
  const cue = (query: string): Cue => {
    const found = find(query);
    const only = found[0];
    if (found.length === 1 && only) return only;
    if (found.length === 0) {
      const first = keysOf(query)[0] ?? "";
      const near = words.filter((w) => w.key.startsWith(first.slice(0, 3))).map((w) => `"${w.text}"`).slice(0, 6);
      throw new CueError(`"${query}" is never spoken here.${near.length > 0 ? ` Similar words: ${near.join(", ")}.` : ""}`);
    }
    throw new CueError(`"${query}" is spoken ${found.length} times (${found.map((c) => `…${around(c)}…`).join(" / ")}). Use a longer phrase.`);
  };
  const span = (fromText: string, toText: string): Span => {
    const start = cue(fromText);
    const end = find(toText).find((c) => c.start >= start.start);
    if (!end) throw new CueError(`"${toText}" is not spoken after "${fromText}".`);
    return { start: start.start, end: end.end, words: words.filter((w) => w.start >= start.start && w.end <= end.end) };
  };
  return { cue, find, span };
}

function makeSegment(voice: Voiceover, from: string | number | undefined, until: string | number | undefined): VoiceSegment {
  const start = from === undefined ? 0 : typeof from === "number" ? from : voice(from).start;
  const end = until === undefined
    ? voice.frames
    : typeof until === "number"
      ? until
      : (voice.find(until).find((c) => c.start > start)?.start ?? Number.NaN);
  if (Number.isNaN(end)) throw new CueError(`"${String(until)}" is not spoken after ${from === undefined ? "the start" : `"${String(from)}"`}.`);
  if (!(end > start)) throw new CueError(`The segment from ${String(from ?? 0)} until ${String(until)} is empty.`);
  const words = voice.words
    .filter((w) => w.start >= start && w.start < end)
    .map((w) => ({ ...w, start: w.start - start, end: w.end - start }));
  const segment: VoiceSegment = Object.assign(makeCues(words, voice.fps, end - start), { voice, start });
  return segment;
}

/** The lookups over some words, as a callable Cues: what a voiceover, a segment and narration read back from JSON all are. */
function makeCues(words: ReadonlyArray<Word>, fps: number, frames: number): Cues {
  const { cue, find, span } = lookups(words);
  const cues: Cues = Object.assign(cue, { find, span, words, fps, frames });
  cuesMade.add(cues);
  return cues;
}

/**
 * Narration as JSON (film.json): its words in frames from its own start, the fps those frames
 * are in, and its length in frames. What `t.voice()` props are written as, and what an audio clip
 * that plays narration carries, so a build keeps the words and a player can show them.
 */
export type CuesJson = {
  readonly fps: number;
  readonly frames: number;
  readonly words: ReadonlyArray<{ readonly text: string; readonly start: number; readonly end: number }>;
};

/** The narration's JSON form (`CuesJson`). A voiceover's audio and window are not part of it: the words are. */
export const cuesToJson = (cues: Cues): CuesJson => ({ fps: cues.fps, frames: cues.frames, words: cues.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) });

const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Narration read back from its JSON form (`cuesToJson`); a CueError names what is wrong with the JSON. */
export function cuesFromJson(json: unknown): Cues {
  if (!isRecord(json)) throw new CueError(`Narration must be an object with fps, frames and words, not ${typeof json}.`);
  const fps = json["fps"], frames = json["frames"], words = json["words"];
  if (!isFiniteNumber(fps) || !(fps > 0)) throw new CueError("Narration needs an fps above 0.");
  if (!isFiniteNumber(frames) || !(frames >= 0)) throw new CueError("Narration needs a length in frames, 0 or more.");
  if (!Array.isArray(words)) throw new CueError("Narration needs a words array.");
  const items: ReadonlyArray<unknown> = words;
  const read = items.map((word, i): Word => {
    if (!isRecord(word)) throw new CueError(`Narration word ${i} is not an object.`);
    const text = word["text"], start = word["start"], end = word["end"];
    if (typeof text !== "string" || !isFiniteNumber(start) || !isFiniteNumber(end)) throw new CueError(`Narration word ${i} needs text, start and end.`);
    if (!(start >= 0 && end >= start)) throw new CueError(`Narration word ${i} ("${text}") must start at 0 or later and end after it starts.`);
    return { text, key: normalize(text), start, end };
  });
  return makeCues(read, fps, frames);
}

/**
 * A voiceover over words already timed in frames (cues, or their JSON form): the narration of
 * `audio` from `from` seconds into it, as long as the cues. What a build reads back for a clip
 * that plays narration; also how narration is made from words that were never a transcript file.
 */
export function narration(audio: AudioAsset, cues: Cues | CuesJson, from = 0): Voiceover {
  const timed = isCues(cues) ? cues : cuesFromJson(cues);
  const voice: Voiceover = Object.assign(makeCues(timed.words, timed.fps, timed.frames), {
    audio, from, to: from + timed.frames / timed.fps,
    segment: (segmentFrom?: string | number, until?: string | number) => makeSegment(voice, segmentFrom, until),
  });
  voiceoversMade.add(voice);
  return voice;
}

/** Reads a transcript and turns its words into cues, in frames from `from` (default 0 s). */
export function voiceover({ audio, transcript, fps, from = 0, to = Infinity, fix = {} }: VoiceoverOptions): Voiceover {
  const raw = parseTranscript(transcript)
    .filter((w) => w.start >= from && w.end <= to)
    .map((w) => ({ text: w.text, key: normalize(w.text), start: (w.start - from) * fps, end: (w.end - from) * fps }));
  // Split hyphenated transcript words so they line up with keysOf().
  const split = raw.flatMap((w) => {
    const keys = keysOf(w.text);
    if (keys.length <= 1) return [w];
    const step = (w.end - w.start) / keys.length;
    return keys.map((key, i) => ({ text: key, key, start: w.start + step * i, end: w.start + step * (i + 1) }));
  });
  const words = applyFixes(split.filter((w) => w.key.length > 0), fix);
  const last = words[words.length - 1];
  const frames = Number.isFinite(to) ? (to - from) * fps : (last?.end ?? 0);
  const voice: Voiceover = Object.assign(makeCues(words, fps, frames), {
    audio, from, to: Number.isFinite(to) ? to : from + frames / fps,
    segment: (segmentFrom?: string | number, until?: string | number) => makeSegment(voice, segmentFrom, until),
  });
  voiceoversMade.add(voice);
  return voice;
}
