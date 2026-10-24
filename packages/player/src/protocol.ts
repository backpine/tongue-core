import type { ClipSummary, PlanSummary } from "@tongue/film";

// Messages between the player (main thread) and its frame workers, over a MessagePort. Every
// message is parsed from `unknown` on arrival: a malformed one is dropped, never trusted.

export type ToWorker =
  /** Load a film: import its module, plan it, load its assets. Answered with "ready" or "error". */
  | { readonly kind: "init"; readonly film: string; readonly assets: string }
  /** Render one frame and send its pixels back. */
  | { readonly kind: "frame"; readonly id: number; readonly frame: number; readonly scale: number }
  /** Mix the soundtrack (one worker does this per film). */
  | { readonly kind: "mix" };

export type FromWorker =
  | { readonly kind: "ready"; readonly info: PlanSummary }
  | { readonly kind: "frame"; readonly id: number; readonly frame: number; readonly scale: number; readonly width: number; readonly height: number; readonly rgba: Uint8Array; readonly ms: number }
  | { readonly kind: "mix"; readonly sampleRate: number; readonly left: Float32Array; readonly right: Float32Array }
  /** `id` is the request that failed, or null when loading the film failed. */
  | { readonly kind: "error"; readonly id: number | null; readonly message: string };

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isString = (v: unknown): v is string => typeof v === "string";
const listOf = <T>(v: unknown, item: (x: unknown) => T | null): ReadonlyArray<T> | null => {
  if (!Array.isArray(v)) return null;
  const out: Array<T> = [];
  for (const x of v) {
    const parsed = item(x);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
};

export function parseToWorker(data: unknown): ToWorker | null {
  if (!isRecord(data)) return null;
  switch (data["kind"]) {
    case "init": {
      const film = data["film"], assets = data["assets"];
      return isString(film) && isString(assets) ? { kind: "init", film, assets } : null;
    }
    case "frame": {
      const id = data["id"], frame = data["frame"], scale = data["scale"];
      return isNumber(id) && isNumber(frame) && isNumber(scale) && scale > 0 ? { kind: "frame", id, frame, scale } : null;
    }
    case "mix":
      return { kind: "mix" };
    default:
      return null;
  }
}

const CLIP_KINDS: ReadonlyArray<ClipSummary["kind"]> = ["scene", "inline", "video", "image", "audio"];
const clipKind = (v: unknown): ClipSummary["kind"] | null => CLIP_KINDS.find((k) => k === v) ?? null;

function parseClip(v: unknown): ClipSummary | null {
  if (!isRecord(v)) return null;
  const id = v["id"], what = v["what"], start = v["start"], end = v["end"], kind = clipKind(v["kind"]);
  return isString(id) && isString(what) && isNumber(start) && isNumber(end) && kind ? { id, kind, what, start, end } : null;
}

function parseTransition(v: unknown): PlanSummary["tracks"][number]["transitions"][number] | null {
  if (!isRecord(v)) return null;
  const style = v["style"], from = v["from"], to = v["to"], start = v["start"], end = v["end"], keys = v["sharedKeys"];
  const sharedKeys = keys === null ? null : listOf(keys, (k) => (isString(k) ? k : null));
  if (!isString(style) || !isString(from) || !isString(to) || !isNumber(start) || !isNumber(end) || (keys !== null && sharedKeys === null)) return null;
  return { style, from, to, start, end, sharedKeys };
}

function parseTrack(v: unknown): PlanSummary["tracks"][number] | null {
  if (!isRecord(v)) return null;
  const id = v["id"], kind = v["kind"];
  const clips = listOf(v["clips"], parseClip);
  const transitions = listOf(v["transitions"], parseTransition);
  return isString(id) && isString(kind) && clips && transitions ? { id, kind, clips, transitions } : null;
}

function parseAsset(v: unknown): PlanSummary["assets"][number] | null {
  if (!isRecord(v)) return null;
  const kind = v["kind"], name = v["name"], source = v["source"];
  return isString(kind) && isString(name) && isString(source) ? { kind, name, source } : null;
}

/** A plan summary (see summarizePlan in @tongue/film), checked field by field. */
export function parsePlanSummary(v: unknown): PlanSummary | null {
  if (!isRecord(v)) return null;
  const width = v["width"], height = v["height"], fps = v["fps"], length = v["length"], seconds = v["seconds"];
  const tracks = listOf(v["tracks"], parseTrack);
  const assets = listOf(v["assets"], parseAsset);
  const warnings = listOf(v["warnings"], (w) => (isString(w) ? w : null));
  if (!isNumber(width) || !isNumber(height) || !isNumber(fps) || !isNumber(length) || !isNumber(seconds) || !tracks || !assets || !warnings) return null;
  return { width, height, fps, length, seconds, tracks, assets, warnings };
}

export function parseFromWorker(data: unknown): FromWorker | null {
  if (!isRecord(data)) return null;
  switch (data["kind"]) {
    case "ready": {
      const info = parsePlanSummary(data["info"]);
      return info ? { kind: "ready", info } : null;
    }
    case "frame": {
      const id = data["id"], frame = data["frame"], scale = data["scale"], width = data["width"], height = data["height"], rgba = data["rgba"], ms = data["ms"];
      if (!isNumber(id) || !isNumber(frame) || !isNumber(scale) || !isNumber(width) || !isNumber(height) || !isNumber(ms) || !(rgba instanceof Uint8Array)) return null;
      if (rgba.length !== width * height * 4) return null;
      return { kind: "frame", id, frame, scale, width, height, rgba, ms };
    }
    case "mix": {
      const sampleRate = data["sampleRate"], left = data["left"], right = data["right"];
      if (!isNumber(sampleRate) || !(left instanceof Float32Array) || !(right instanceof Float32Array)) return null;
      return { kind: "mix", sampleRate, left, right };
    }
    case "error": {
      const id = data["id"], message = data["message"];
      return { kind: "error", id: isNumber(id) ? id : null, message: isString(message) ? message : "unknown error" };
    }
    default:
      return null;
  }
}
