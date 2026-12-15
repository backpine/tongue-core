import { DEFAULT_SETTINGS, isEncoderName, type EncoderName, type EncoderSettings } from "../encode/encoders.ts";
import { STAGES } from "./events.ts";
import type { StageTimes } from "./stopwatch.ts";
import { isRasterName, type RasterName } from "../raster/rasters.ts";
import { isRecord } from "../guards.ts";

// What the render coordinator and its workers say to each other. The job travels as JSON in the
// worker's argv, segments as JSON lines on its stdin, reports as text lines on its stdout. Everything
// that crosses the process boundary is parsed from `unknown`.

/** How a render process loads the film: a film module it imports, or a build (build.json, or a
 *  variant of it naming another film.json) it opens. */
export type FilmSource =
  | { readonly kind: "module"; readonly film: string }
  | { readonly kind: "build"; readonly dir: string; readonly manifest: string };

export interface WorkerJob {
  readonly source: FilmSource;
  /** The render's own folder (removed when it ends): where the worker's decoders put their FIFOs. */
  readonly work: string;
  /** Where each video is decoded from, by asset name (absolute paths). */
  readonly videos: Readonly<Record<string, string>>;
  readonly assetsDir: string;
  readonly scale: number;
  readonly raster: RasterName;
  readonly encoder: EncoderName;
  readonly settings: EncoderSettings;
  readonly ffmpeg: string;
  readonly ffprobe: string;
}

/** Frames [from, to): what a worker is given to draw at a time (see runs.ts). */
export interface Segment {
  readonly id: number;
  readonly from: number;
  readonly to: number;
}

/** What a worker did over the render: its frames, its milliseconds by stage, and its decoders' work. */
export interface WorkerStats {
  readonly frames: number;
  readonly times: StageTimes;
  readonly decoderStarts: number;
  readonly framesSkipped: number;
}

export type WorkerReport =
  | { readonly kind: "ready"; readonly ms: number }
  | { readonly kind: "progress"; readonly id: number; readonly frames: number }
  /** Every frame of segment `id` is drawn and with its encoder: the worker wants the next one. */
  | { readonly kind: "drawn"; readonly id: number; readonly ms: number }
  /** Frames [from, to), each contiguous run of segments the worker drew, encoded into `out`: a
   *  closed-GOP piece of the video, finished. */
  | { readonly kind: "piece"; readonly from: number; readonly to: number; readonly out: string }
  /** Sent once, after the last piece, just before the worker exits. */
  | { readonly kind: "stats"; readonly stats: WorkerStats }
  /** The worker is about to exit: a frame failed to draw, or (no frame) loading or encoding failed. */
  | { readonly kind: "failed"; readonly frame: number | null; readonly message: string };

export class ProtocolError extends Error {
  override readonly name = "ProtocolError";
}

function record(text: string, what: string): Readonly<Record<string, unknown>> {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value)) throw new ProtocolError(`${what} must be a JSON object`);
  return value;
}

const str = (r: Readonly<Record<string, unknown>>, key: string, what: string): string => {
  const v = r[key];
  if (typeof v !== "string") throw new ProtocolError(`${what}: "${key}" must be a string`);
  return v;
};
const num = (r: Readonly<Record<string, unknown>>, key: string, what: string): number => {
  const v = r[key];
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ProtocolError(`${what}: "${key}" must be a number`);
  return v;
};

function parseSettings(v: unknown): EncoderSettings {
  if (!isRecord(v)) return DEFAULT_SETTINGS;
  const optional = (key: string): number | null => (typeof v[key] === "number" ? num(v, key, "settings") : null);
  return {
    preset: typeof v["preset"] === "string" ? v["preset"] : DEFAULT_SETTINGS.preset,
    crf: optional("crf") ?? DEFAULT_SETTINGS.crf,
    threads: optional("threads") ?? DEFAULT_SETTINGS.threads,
    qp: optional("qp"),
    gop: optional("gop"),
    x264Params: typeof v["x264Params"] === "string" ? v["x264Params"] : "",
  };
}

/** An object of strings, such as the videos' paths by name. */
const strings = (r: Readonly<Record<string, unknown>>, key: string, what: string): Readonly<Record<string, string>> => {
  const v = r[key];
  if (!isRecord(v)) throw new ProtocolError(`${what}: "${key}" must be an object`);
  const out: Record<string, string> = {};
  for (const [k, value] of Object.entries(v)) {
    if (typeof value !== "string") throw new ProtocolError(`${what}: "${key}.${k}" must be a string`);
    out[k] = value;
  }
  return out;
};

const list = (r: Readonly<Record<string, unknown>>, key: string, what: string): ReadonlyArray<unknown> => {
  const v = r[key];
  if (!Array.isArray(v)) throw new ProtocolError(`${what}: "${key}" must be an array`);
  return v;
};

const stringList = (r: Readonly<Record<string, unknown>>, key: string, what: string): ReadonlyArray<string> =>
  list(r, key, what).map((v, i) => {
    if (typeof v !== "string") throw new ProtocolError(`${what}: "${key}[${i}]" must be a string`);
    return v;
  });

/** A film source from parsed JSON. */
export function parseSource(v: unknown, what: string): FilmSource {
  if (!isRecord(v)) throw new ProtocolError(`${what}: "source" must be an object`);
  if (v["kind"] === "module") return { kind: "module", film: str(v, "film", what) };
  if (v["kind"] === "build") return { kind: "build", dir: str(v, "dir", what), manifest: str(v, "manifest", what) };
  throw new ProtocolError(`${what}: "source.kind" must be "module" or "build"`);
}

export const RENDER_PROTOCOL = 1;

export function workerMessage(job: WorkerJob | SoundJob): string {
  return JSON.stringify({ ...job, protocol: RENDER_PROTOCOL });
}

function requireProtocol(r: Readonly<Record<string, unknown>>) {
  if (r["protocol"] !== RENDER_PROTOCOL) throw new ProtocolError("Incompatible render worker protocol");
}

export function parseJob(text: string): WorkerJob {
  const r = record(text, "job");
  requireProtocol(r);
  const raster = str(r, "raster", "job"), encoder = str(r, "encoder", "job");
  if (!isRasterName(raster)) throw new ProtocolError(`job: unknown raster "${raster}"`);
  if (!isEncoderName(encoder)) throw new ProtocolError(`job: unknown encoder "${encoder}"`);
  return {
    source: parseSource(r["source"], "job"), work: str(r, "work", "job"), videos: strings(r, "videos", "job"), assetsDir: str(r, "assetsDir", "job"), scale: num(r, "scale", "job"),
    raster, encoder, settings: parseSettings(r["settings"]), ffmpeg: str(r, "ffmpeg", "job"), ffprobe: str(r, "ffprobe", "job"),
  };
}

/** What the soundtrack process is asked to do (its argv, as JSON). Without sound processing it
 *  mixes the film and encodes it in one go ("mix"); with it, the coordinator has it write the
 *  film's stems ("stems"), add audio files together ("sum"), and limit and encode the result
 *  ("finish"), running the processors between those steps itself. Every WAV it writes between
 *  steps is 32-bit float and covers the whole film; only "mix" and "finish" cut [from, to). */
export type SoundJob =
  | {
      readonly mode: "mix";
      readonly source: FilmSource;
      readonly assetsDir: string;
      readonly from: number;
      readonly to: number;
      /** The 16-bit WAV encoded from, and the AAC written. */
      readonly wav: string;
      readonly out: string;
      readonly bitrate: string;
      readonly ffmpeg: string | null;
    }
  | {
      readonly mode: "stems";
      readonly source: FilmSource;
      readonly assetsDir: string;
      /** Each stem: the clips (by id) mixed into it, and its WAV. */
      readonly stems: ReadonlyArray<{ readonly clips: ReadonlyArray<string>; readonly out: string }>;
      /** Everything no stem takes: the other clips, and the sounds scenes make. */
      readonly bed: string;
    }
  | { readonly mode: "sum"; readonly inputs: ReadonlyArray<string>; readonly out: string }
  | {
      readonly mode: "finish";
      readonly inputs: ReadonlyArray<string>;
      readonly fps: number;
      readonly from: number;
      readonly to: number;
      readonly wav: string;
      readonly out: string;
      readonly bitrate: string;
      readonly ffmpeg: string | null;
    };

export function parseSoundJob(text: string): SoundJob {
  const what = "soundtrack";
  const r = record(text, what);
  requireProtocol(r);
  const mode = r["mode"];
  switch (mode) {
    case "mix":
      return {
        mode, source: parseSource(r["source"], what), assetsDir: str(r, "assetsDir", what), from: num(r, "from", what), to: num(r, "to", what),
        wav: str(r, "wav", what), out: str(r, "out", what), bitrate: str(r, "bitrate", what), ffmpeg: r["ffmpeg"] === null ? null : str(r, "ffmpeg", what),
      };
    case "stems":
      return {
        mode, source: parseSource(r["source"], what), assetsDir: str(r, "assetsDir", what), bed: str(r, "bed", what),
        stems: list(r, "stems", what).map((v, i) => {
          if (!isRecord(v)) throw new ProtocolError(`${what}: "stems[${i}]" must be an object`);
          return { clips: stringList(v, "clips", `${what} stems[${i}]`), out: str(v, "out", `${what} stems[${i}]`) };
        }),
      };
    case "sum":
      return { mode, inputs: stringList(r, "inputs", what), out: str(r, "out", what) };
    case "finish":
      return {
        mode, inputs: stringList(r, "inputs", what), fps: num(r, "fps", what), from: num(r, "from", what), to: num(r, "to", what),
        wav: str(r, "wav", what), out: str(r, "out", what), bitrate: str(r, "bitrate", what), ffmpeg: r["ffmpeg"] === null ? null : str(r, "ffmpeg", what),
      };
    default:
      throw new ProtocolError(`${what}: "mode" must be "mix", "stems", "sum" or "finish"`);
  }
}

export function parseSegment(text: string): Segment {
  const r = record(text, "segment");
  return { id: num(r, "id", "segment"), from: num(r, "from", "segment"), to: num(r, "to", "segment") };
}

export function formatReport(r: WorkerReport): string {
  switch (r.kind) {
    case "ready": return `ready ${RENDER_PROTOCOL} ${r.ms.toFixed(0)}`;
    case "progress": return `progress ${r.id} ${r.frames}`;
    case "drawn": return `drawn ${r.id} ${r.ms.toFixed(0)}`;
    // Paths and messages as JSON strings, so they stay on one line.
    case "piece": return `piece ${r.from} ${r.to} ${JSON.stringify(r.out)}`;
    case "stats": return `stats ${JSON.stringify(r.stats)}`;
    case "failed": return `failed ${r.frame ?? "-"} ${JSON.stringify(r.message)}`;
  }
}

/** A JSON string, or null. */
function jsonString(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

function parseStats(text: string): WorkerStats | null {
  let value: unknown = null;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value) || !isRecord(value["times"])) return null;
  const times = value["times"];
  const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  const out: StageTimes = { decode: 0, compose: 0, upload: 0, raster: 0, encode: 0, finish: 0 };
  for (const stage of STAGES) {
    const ms = times[stage];
    if (!finite(ms)) return null;
    out[stage] = ms;
  }
  const frames = value["frames"], decoderStarts = value["decoderStarts"], framesSkipped = value["framesSkipped"];
  if (!finite(frames) || !finite(decoderStarts) || !finite(framesSkipped)) return null;
  return { frames, times: out, decoderStarts, framesSkipped };
}

/** A report line; anything else a worker prints (logs) is not a report. */
export function parseReport(line: string): WorkerReport | null {
  const stats = /^stats (\{.*\})$/.exec(line.trim());
  if (stats) {
    const parsed = parseStats(stats[1] ?? "");
    return parsed ? { kind: "stats", stats: parsed } : null;
  }
  const piece = /^piece (\d+) (\d+) (".*")$/.exec(line.trim());
  if (piece) {
    const out = jsonString(piece[3] ?? "");
    return out === null ? null : { kind: "piece", from: Number(piece[1]), to: Number(piece[2]), out };
  }
  const failed = /^failed (-|\d+) (".*")$/.exec(line.trim());
  if (failed) {
    const message = jsonString(failed[2] ?? "");
    return message === null ? null : { kind: "failed", frame: failed[1] === "-" ? null : Number(failed[1]), message };
  }
  const [kind, ...rest] = line.trim().split(" ");
  const n = rest.map(Number);
  if (n.some((v) => !Number.isFinite(v))) return null;
  if (kind === "ready" && n.length === 2 && n[0] === RENDER_PROTOCOL) return { kind, ms: n[1] ?? 0 };
  if (kind === "progress" && n.length === 2) return { kind, id: n[0] ?? 0, frames: n[1] ?? 0 };
  if (kind === "drawn" && n.length === 2) return { kind, id: n[0] ?? 0, ms: n[1] ?? 0 };
  return null;
}

/**
 * Splits [from, to) into segments for `workers` workers. Sizes shrink towards the end (each is the
 * remaining work over twice the workers, within [min, max]) so the last segments finish together
 * instead of one worker trailing alone.
 */
export function planSegments(from: number, to: number, workers: number, size: { readonly min: number; readonly max: number }): ReadonlyArray<{ readonly from: number; readonly to: number }> {
  const out: Array<{ readonly from: number; readonly to: number }> = [];
  let at = from;
  while (at < to) {
    const left = to - at;
    let n = Math.min(size.max, Math.max(size.min, Math.ceil(left / (2 * Math.max(1, workers)))));
    if (left - n < size.min / 2) n = left; // no runt at the very end
    out.push({ from: at, to: at + n });
    at += n;
  }
  return out;
}
