import type { PlanSummary } from "@tongue-core/film";

// Messages between the player (main thread) and its workers, over MessagePorts. Every message is
// parsed from `unknown` when it arrives: a malformed one is dropped, never trusted.
//
// One worker script plays two roles, named in the first message posted to it (with its ports):
//   frames   draws frames (and one of them mixes the soundtrack)
//   video    decodes video proxies for every frame worker, which asks it directly over its own port
//
// The player to a frame worker:
//   open     the build's text files (build.json, film.json, scene bundles), so a worker plans the
//            film without touching the network; answered by "opened" or "error"
//   file     one imported asset file, sent to every worker once the player has it
//   frame    draw one frame at a scale; answered by "frame" (an ImageBitmap, or RGBA bytes)
//   mix      the soundtrack between two frames; answered by "mix"
// The player to the video worker: "file" (info.json and proxy segments), "reset" (a new build) and
// "client" (with a port to one frame worker). A frame worker to the video worker: "want" (video
// frames), answered by "frames".

export type Role = "frames" | "video";

/** The first message to a worker: its role (ports: the player's, then for frames, the video worker's). */
export function parseRole(data: unknown): Role | null {
  return isRecord(data) && (data["role"] === "frames" || data["role"] === "video") ? data["role"] : null;
}

export type FrameOutput = "bitmap" | "rgba";

export type ToWorker =
  | { readonly kind: "forget"; readonly path: string }
  | { readonly kind: "open"; readonly manifest: string; readonly files: Readonly<Record<string, string>> }
  | { readonly kind: "file"; readonly path: string; readonly bytes: Uint8Array; readonly audio: boolean }
  /** `epoch`: the seek epoch a playback frame was asked for in (`Epoch`); null for anything else. */
  | { readonly kind: "frame"; readonly id: number; readonly frame: number; readonly scale: number; readonly output: FrameOutput; readonly epoch: Epoch }
  | { readonly kind: "mix"; readonly id: number; readonly from: number; readonly to: number };

/**
 * How many times playback's playhead had jumped (a seek, not a drag) when a request was made: a
 * later jump supersedes it, and the video worker skips its decodes still queued. Null for requests
 * no jump supersedes (previews, pixels).
 */
export type Epoch = number | null;

export type FramePixels =
  | { readonly kind: "bitmap"; readonly bitmap: ImageBitmap }
  | { readonly kind: "rgba"; readonly rgba: Uint8Array };

export type FromWorker =
  | { readonly kind: "opened"; readonly info: PlanSummary }
  /** `standIn`: a video in it couldn't be decoded here, so its poster stands in (not exact). */
  | { readonly kind: "frame"; readonly id: number; readonly frame: number; readonly scale: number; readonly width: number; readonly height: number; readonly pixels: FramePixels; readonly ms: number; readonly standIn: boolean }
  | { readonly kind: "mix"; readonly id: number; readonly sampleRate: number; readonly left: Float32Array; readonly right: Float32Array }
  /** `id` is the request that failed; null when opening the build failed. */
  | { readonly kind: "error"; readonly id: number | null; readonly message: string; readonly cancelled?: boolean };

export const CANCELLED_PREVIEW = "The preview was superseded by a seek.";
export class MediaCancelled extends Error {}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isString = (v: unknown): v is string => typeof v === "string";
const isFrame = (v: unknown): v is number => isNumber(v) && Number.isInteger(v) && v >= 0;
const isBitmap = (v: unknown): v is ImageBitmap => typeof ImageBitmap !== "undefined" && v instanceof ImageBitmap;
const isEpoch = (v: unknown): v is Epoch => v === null || isFrame(v);

function textFiles(v: unknown): Readonly<Record<string, string>> | null {
  if (!isRecord(v)) return null;
  const out: Record<string, string> = {};
  for (const [path, text] of Object.entries(v)) {
    if (!isString(text)) return null;
    out[path] = text;
  }
  return out;
}

export function parseToWorker(data: unknown): ToWorker | null {
  if (!isRecord(data)) return null;
  switch (data["kind"]) {
    case "forget": return isString(data["path"]) ? { kind: "forget", path: data["path"] } : null;
    case "open": {
      const manifest = data["manifest"], files = textFiles(data["files"]);
      return isString(manifest) && files ? { kind: "open", manifest, files } : null;
    }
    case "file": {
      const path = data["path"], bytes = data["bytes"], audio = data["audio"];
      return isString(path) && bytes instanceof Uint8Array && typeof audio === "boolean" ? { kind: "file", path, bytes, audio } : null;
    }
    case "frame": {
      const id = data["id"], frame = data["frame"], scale = data["scale"], output = data["output"], epoch = data["epoch"];
      if (!isNumber(id) || !isFrame(frame) || !isNumber(scale) || scale <= 0 || !isEpoch(epoch)) return null;
      return output === "bitmap" || output === "rgba" ? { kind: "frame", id, frame, scale, output, epoch } : null;
    }
    case "mix": {
      const id = data["id"], from = data["from"], to = data["to"];
      return isNumber(id) && isFrame(from) && isFrame(to) && to > from ? { kind: "mix", id, from, to } : null;
    }
    default:
      return null;
  }
}

function listOf<T>(v: unknown, item: (x: unknown) => T | null): ReadonlyArray<T> | null {
  if (!Array.isArray(v)) return null;
  const out: Array<T> = [];
  for (const x of v) {
    const parsed = item(x);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
}

const CLIP_KINDS: ReadonlyArray<PlanSummary["tracks"][number]["clips"][number]["kind"]> = ["scene", "inline", "video", "image", "audio"];

function parseClip(v: unknown): PlanSummary["tracks"][number]["clips"][number] | null {
  if (!isRecord(v)) return null;
  const id = v["id"], what = v["what"], start = v["start"], end = v["end"];
  const kind = CLIP_KINDS.find((k) => k === v["kind"]);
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
  const id = v["id"], kind = v["kind"], clips = listOf(v["clips"], parseClip), transitions = listOf(v["transitions"], parseTransition);
  return isString(id) && isString(kind) && clips && transitions ? { id, kind, clips, transitions } : null;
}

function parseAsset(v: unknown): PlanSummary["assets"][number] | null {
  if (!isRecord(v)) return null;
  const kind = v["kind"], name = v["name"], source = v["source"];
  return isString(kind) && isString(name) && isString(source) ? { kind, name, source } : null;
}

/** A plan summary (summarizePlan in @tongue-core/film), checked field by field. */
export function parsePlanSummary(v: unknown): PlanSummary | null {
  if (!isRecord(v)) return null;
  const width = v["width"], height = v["height"], fps = v["fps"], length = v["length"], seconds = v["seconds"];
  const tracks = listOf(v["tracks"], parseTrack), assets = listOf(v["assets"], parseAsset), warnings = listOf(v["warnings"], (w) => (isString(w) ? w : null));
  if (!isNumber(width) || !isNumber(height) || !isNumber(fps) || !isNumber(length) || !isNumber(seconds) || !tracks || !assets || !warnings) return null;
  return { width, height, fps, length, seconds, tracks, assets, warnings };
}

function parsePixels(v: unknown, width: number, height: number): FramePixels | null {
  if (!isRecord(v)) return null;
  if (v["kind"] === "bitmap") {
    const bitmap = v["bitmap"];
    return isBitmap(bitmap) ? { kind: "bitmap", bitmap } : null;
  }
  if (v["kind"] === "rgba") {
    const rgba = v["rgba"];
    return rgba instanceof Uint8Array && rgba.length === width * height * 4 ? { kind: "rgba", rgba } : null;
  }
  return null;
}

export function parseFromWorker(data: unknown): FromWorker | null {
  if (!isRecord(data)) return null;
  switch (data["kind"]) {
    case "opened": {
      const info = parsePlanSummary(data["info"]);
      return info ? { kind: "opened", info } : null;
    }
    case "frame": {
      const id = data["id"], frame = data["frame"], scale = data["scale"], width = data["width"], height = data["height"], ms = data["ms"], standIn = data["standIn"];
      if (!isNumber(id) || !isFrame(frame) || !isNumber(scale) || !isNumber(width) || !isNumber(height) || !isNumber(ms) || typeof standIn !== "boolean") return null;
      const pixels = parsePixels(data["pixels"], width, height);
      return pixels ? { kind: "frame", id, frame, scale, width, height, pixels, ms, standIn } : null;
    }
    case "mix": {
      const id = data["id"], sampleRate = data["sampleRate"], left = data["left"], right = data["right"];
      if (!isNumber(id) || !isNumber(sampleRate) || !(left instanceof Float32Array) || !(right instanceof Float32Array)) return null;
      return { kind: "mix", id, sampleRate, left, right };
    }
    case "error": {
      const id = data["id"], message = data["message"];
      return { kind: "error", id: isNumber(id) ? id : null, message: isString(message) ? message : "unknown error", ...(data["cancelled"] === true ? { cancelled: true } : {}) };
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------- the video worker

export type ToVideo =
  | { readonly kind: "failure"; readonly path: string; readonly message: string }
  | { readonly kind: "forget"; readonly path: string }
  | { readonly kind: "file"; readonly path: string; readonly bytes: Uint8Array }
  | { readonly kind: "reset" }
  /** Playback jumped: playback decodes of earlier epochs still queued are skipped. */
  | { readonly kind: "epoch"; readonly epoch: number }
  /** A port to a frame worker comes with it. */
  | { readonly kind: "client" };

export function parseToVideo(data: unknown): ToVideo | null {
  if (!isRecord(data)) return null;
  switch (data["kind"]) {
    case "failure": return isString(data["path"]) && isString(data["message"]) ? { kind: "failure", path: data["path"], message: data["message"] } : null;
    case "forget": return isString(data["path"]) ? { kind: "forget", path: data["path"] } : null;
    case "file": {
      const path = data["path"], bytes = data["bytes"];
      return isString(path) && bytes instanceof Uint8Array ? { kind: "file", path, bytes } : null;
    }
    case "reset":
      return { kind: "reset" };
    case "epoch": {
      const epoch = data["epoch"];
      return isFrame(epoch) ? { kind: "epoch", epoch } : null;
    }
    case "client":
      return { kind: "client" };
    default:
      return null;
  }
}

export function parseMediaNeed(data: unknown): ReadonlyArray<string> | null {
  if (!isRecord(data) || data["kind"] !== "need") return null;
  return listOf(data["paths"], (value) => isString(value) ? value : null);
}

/** A frame of a video, by the video's name and its own frame numbering. */
export interface VideoFrameWant {
  readonly video: string;
  readonly frame: number;
}

export interface VideoFrameGot extends VideoFrameWant {
  readonly width: number;
  readonly height: number;
  /** The frame as an image the raster takes (a YUV image, or QOI); null when it couldn't be decoded (`error` says why). */
  readonly image: Uint8Array | null;
  readonly error: string | null;
}

/** Frames a frame worker wants decoded, for a request made in `epoch`. */
export type VideoRequest = { readonly kind: "want"; readonly id: number; readonly epoch: Epoch; readonly frames: ReadonlyArray<VideoFrameWant> };
export type VideoReply = { readonly kind: "frames"; readonly id: number; readonly frames: ReadonlyArray<VideoFrameGot> };

function parseWant(v: unknown): VideoFrameWant | null {
  if (!isRecord(v)) return null;
  const video = v["video"], frame = v["frame"];
  return isString(video) && isFrame(frame) ? { video, frame } : null;
}

export function parseVideoRequest(data: unknown): VideoRequest | null {
  if (!isRecord(data) || data["kind"] !== "want") return null;
  const id = data["id"], epoch = data["epoch"], frames = listOf(data["frames"], parseWant);
  return isNumber(id) && isEpoch(epoch) && frames ? { kind: "want", id, epoch, frames } : null;
}

function parseGot(v: unknown): VideoFrameGot | null {
  const want = parseWant(v);
  if (!want || !isRecord(v)) return null;
  const width = v["width"], height = v["height"], image = v["image"], error = v["error"];
  if (!isNumber(width) || !isNumber(height)) return null;
  if (image instanceof Uint8Array && image.length > 0) return { ...want, width, height, image, error: null };
  return image === null && isString(error) ? { ...want, width, height, image: null, error } : null;
}

export function parseVideoReply(data: unknown): VideoReply | null {
  if (!isRecord(data) || data["kind"] !== "frames") return null;
  const id = data["id"], frames = listOf(data["frames"], parseGot);
  return isNumber(id) && frames ? { kind: "frames", id, frames } : null;
}
