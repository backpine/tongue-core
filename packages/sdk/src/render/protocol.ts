import { DEFAULT_SETTINGS, isEncoderName, type EncoderName, type EncoderSettings } from "../encode/encoders.ts";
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
  readonly root: string;
  readonly assetsDir: string;
  readonly scale: number;
  readonly raster: RasterName;
  readonly encoder: EncoderName;
  readonly settings: EncoderSettings;
  readonly ffmpeg: string;
  readonly ffprobe: string;
}

/** Frames [from, to) encoded on their own into `out`: a closed-GOP piece of the video. */
export interface Segment {
  readonly id: number;
  readonly from: number;
  readonly to: number;
  readonly out: string;
}

export type WorkerReport =
  | { readonly kind: "ready"; readonly ms: number }
  | { readonly kind: "progress"; readonly id: number; readonly frames: number }
  | { readonly kind: "done"; readonly id: number; readonly ms: number }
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

/** A film source from parsed JSON. */
export function parseSource(v: unknown, what: string): FilmSource {
  if (!isRecord(v)) throw new ProtocolError(`${what}: "source" must be an object`);
  if (v["kind"] === "module") return { kind: "module", film: str(v, "film", what) };
  if (v["kind"] === "build") return { kind: "build", dir: str(v, "dir", what), manifest: str(v, "manifest", what) };
  throw new ProtocolError(`${what}: "source.kind" must be "module" or "build"`);
}

export function parseJob(text: string): WorkerJob {
  const r = record(text, "job");
  const raster = str(r, "raster", "job"), encoder = str(r, "encoder", "job");
  if (!isRasterName(raster)) throw new ProtocolError(`job: unknown raster "${raster}"`);
  if (!isEncoderName(encoder)) throw new ProtocolError(`job: unknown encoder "${encoder}"`);
  return {
    source: parseSource(r["source"], "job"), root: str(r, "root", "job"), assetsDir: str(r, "assetsDir", "job"), scale: num(r, "scale", "job"),
    raster, encoder, settings: parseSettings(r["settings"]), ffmpeg: str(r, "ffmpeg", "job"), ffprobe: str(r, "ffprobe", "job"),
  };
}

export function parseSegment(text: string): Segment {
  const r = record(text, "segment");
  return { id: num(r, "id", "segment"), from: num(r, "from", "segment"), to: num(r, "to", "segment"), out: str(r, "out", "segment") };
}

export function formatReport(r: WorkerReport): string {
  switch (r.kind) {
    case "ready": return `ready ${r.ms.toFixed(0)}`;
    case "progress": return `progress ${r.id} ${r.frames}`;
    case "done": return `done ${r.id} ${r.ms.toFixed(0)}`;
    // The message as a JSON string, so it stays on one line.
    case "failed": return `failed ${r.frame ?? "-"} ${JSON.stringify(r.message)}`;
  }
}

/** A report line; anything else a worker prints (logs) is not a report. */
export function parseReport(line: string): WorkerReport | null {
  const failed = /^failed (-|\d+) (".*")$/.exec(line.trim());
  if (failed) {
    let message: unknown = null;
    try {
      message = JSON.parse(failed[2] ?? "");
    } catch {
      return null;
    }
    return typeof message === "string" ? { kind: "failed", frame: failed[1] === "-" ? null : Number(failed[1]), message } : null;
  }
  const [kind, ...rest] = line.trim().split(" ");
  const n = rest.map(Number);
  if (n.some((v) => !Number.isFinite(v))) return null;
  if (kind === "ready" && n.length === 1) return { kind, ms: n[0] ?? 0 };
  if (kind === "progress" && n.length === 2) return { kind, id: n[0] ?? 0, frames: n[1] ?? 0 };
  if (kind === "done" && n.length === 2) return { kind, id: n[0] ?? 0, ms: n[1] ?? 0 };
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
