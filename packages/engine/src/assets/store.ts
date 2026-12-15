import { declaredAssets, type Asset, type AudioAsset, type ImageAsset, type VideoAsset } from "@tongue-core/film/model";
import { readWav } from "./codecs/wav.ts";
import { isYuvImage, yuvImageSize } from "../media/yuv.ts";
import type { PcmAudio } from "./codecs/types.ts";
import { importedPath, videoInfoPath, videoPosterPath } from "./paths.ts";
import { parseFont } from "../text/ttf.ts";
import { FontLibrary } from "../text/fonts.ts";

// Loads imported assets for rendering. The same code runs in Bun (reading files), the browser and
// Workers (fetching); only the fetcher differs.

export interface LoadedImage {
  /** The QOI file, handed to the rasterizer as is. */
  readonly qoi: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** Alpha decoder selected at import. Older metadata describes opaque footage. */
export type VideoAlpha = "vp9" | "vp8" | "native";

export interface VideoInfo {
  readonly alpha?: VideoAlpha;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly frames: number;
  /** Seconds. */
  readonly duration: number;
}

export interface LoadedVideo {
  readonly info: VideoInfo;
  /** Stands in for frames nobody can decode here (a Worker preview). */
  readonly poster: LoadedImage | null;
}

export interface LoadedAssets {
  readonly audioWindow?: (name: string, fromSeconds: number, toSeconds: number) => PcmAudio | null;
  readonly fonts: FontLibrary;
  readonly images: ReadonlyMap<string, LoadedImage>;
  readonly audio: ReadonlyMap<string, PcmAudio>;
  readonly videos: ReadonlyMap<string, LoadedVideo>;
}

/** Reads one imported file, given its path inside the imported assets folder. */
export type Fetcher = (path: string) => Promise<Uint8Array>;

export class AssetError extends Error {
  override readonly name = "AssetError";
}

/** An image's size, QOI or a YUV frame (what video frames are). */
export function imageSize(bytes: Uint8Array): { readonly width: number; readonly height: number } {
  return isYuvImage(bytes) ? yuvImageSize(bytes) : qoiSize(bytes);
}

export function qoiSize(bytes: Uint8Array): { readonly width: number; readonly height: number } {
  if (bytes.length < 14 || String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0) !== "qoif") throw new AssetError("Not a QOI image.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(4), height: view.getUint32(8) };
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

export function parseVideoInfo(bytes: Uint8Array, name: string): VideoInfo {
  const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
  const field = (key: string) => {
    const v = isRecord(value) ? value[key] : undefined;
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new AssetError(`video "${name}": info.json needs a positive ${key}.`);
    return v;
  };
  const alpha = isRecord(value) ? value["alpha"] : undefined;
  if (alpha !== undefined && alpha !== "vp9" && alpha !== "vp8" && alpha !== "native") throw new AssetError("Unrecognized video alpha encoding.");
  // Both the server decoder and the proxy sample a fixed-rate grid. For VFR the
  // container's coded picture count can end long before the last presentation tick.
  const coded = field("frames");
  const tail = proxyFrom(value)?.segments.at(-1);
  const frames = tail ? tail.first + tail.frames : coded;
  return { ...(alpha ? { alpha } : {}), width: field("width"), height: field("height"), fps: field("fps"), frames, duration: field("duration") };
}

/** A video's proxy, from its info.json: how to decode it, and which frames each segment holds. */
export interface ProxyInfo {
  /** The lower half of each decoded frame holds a grayscale opacity plane. */
  readonly alphaLayout?: "below";
  /** The RFC 6381 codec string (avc1.64001f). */
  readonly codec: string;
  readonly width: number;
  readonly height: number;
  /** Segment k holds the video's frames [first, first + frames), in order. */
  readonly segments: ReadonlyArray<{ readonly first: number; readonly frames: number }>;
}

/** The proxy facts in a video's info.json, or null when it has no proxy. */
export function parseProxyInfo(bytes: Uint8Array): ProxyInfo | null {
  return proxyFrom(JSON.parse(new TextDecoder().decode(bytes)));
}

function proxyFrom(value: unknown): ProxyInfo | null {
  const proxy = isRecord(value) ? value["proxy"] : undefined;
  if (!isRecord(proxy)) return null;
  const codec = proxy["codec"], width = proxy["width"], height = proxy["height"], list = proxy["segments"];
  if (typeof codec !== "string" || typeof width !== "number" || typeof height !== "number" || !Array.isArray(list)) throw new AssetError("info.json: a proxy needs a codec, a size and its segments.");
  let next = 0;
  const segments = list.map((entry: unknown) => {
    const first = isRecord(entry) ? entry["first"] : undefined, frames = isRecord(entry) ? entry["frames"] : undefined;
    if (typeof first !== "number" || typeof frames !== "number") throw new AssetError("info.json: each proxy segment needs its first frame and a frame count.");
    if (first !== next || !Number.isSafeInteger(frames) || frames <= 0 || !Number.isSafeInteger(first + frames))
      throw new AssetError("info.json: expected contiguous, non-empty proxy segments.");
    next += frames;
    return { first, frames };
  });
  const layout = proxy["alphaLayout"];
  if (layout !== undefined && (layout !== "below" || width <= 0 || width % 2 !== 0 || height <= 0 || height % 4 !== 0)) throw new AssetError("Invalid video proxy alpha layout.");
  return { codec, width, height, segments, ...(layout === "below" ? { alphaLayout: layout } : {}) };
}

export interface LoadOptions {
  /** Decode audio (only the soundtrack needs it). Default true. */
  readonly audio?: boolean;
}

/** Loads every asset (default: every asset the film's modules declared). */
export async function loadAssets(assets: ReadonlyArray<Asset> = declaredAssets(), fetch: Fetcher, options: LoadOptions = {}): Promise<LoadedAssets> {
  const fonts = new FontLibrary();
  const images = new Map<string, LoadedImage>();
  const audio = new Map<string, PcmAudio>();
  const videos = new Map<string, LoadedVideo>();
  const read = (asset: Asset, path: string) => fetch(path).catch((e: unknown) => {
    throw new AssetError(`Could not load ${asset.kind} "${asset.name}" (${path}): ${e instanceof Error ? e.message : String(e)}. Import the film's assets first.`);
  });
  await Promise.all(assets.map(async (asset) => {
    if (asset.kind === "audio" && options.audio === false) return;
    const bytes = await read(asset, importedPath(asset));
    switch (asset.kind) {
      case "font": fonts.add(asset, parseFont(bytes)); break;
      case "image": images.set(asset.name, { qoi: bytes, ...qoiSize(bytes) }); break;
      case "audio": audio.set(asset.name, readWav(bytes)); break;
      case "video": {
        const info = parseVideoInfo(bytes, asset.name);
        const poster = await fetch(videoPosterPath(asset)).then((qoi) => ({ qoi, ...qoiSize(qoi) }), () => null);
        videos.set(asset.name, { info, poster });
        break;
      }
    }
  }));
  return { fonts, images, audio, videos };
}

/** Assets that arrive a file at a time (a player fetching what the frames near the playhead
 *  need): the maps a renderer reads at draw time, filled as files come. Drawing a frame whose
 *  files aren't here yet throws, as with any missing asset; nothing is drawn half loaded. */
export class AssetShelf implements LoadedAssets {
  private readonly pendingPosters = new Map<string, LoadedImage>();
  private readonly audioInfo = new Map<string, { readonly sampleRate: number; readonly segments: ReadonlyArray<{ readonly first: number; readonly samples: number }> }>();
  private readonly audioParts = new Map<string, Map<number, PcmAudio>>();
  readonly fonts = new FontLibrary();
  readonly images = new Map<string, LoadedImage>();
  readonly audio = new Map<string, PcmAudio>();
  readonly videos = new Map<string, LoadedVideo>();
  private readonly held = new Set<string>();

  /** Puts one imported file of `asset` on the shelf: `path` says which (a video is its info and
   *  its poster). Audio is decoded only when `audio` is true (only a soundtrack needs it). */
  add(asset: Asset, path: string, bytes: Uint8Array, audio = true): void {
    switch (asset.kind) {
      case "font": this.fonts.add(asset, parseFont(bytes)); break;
      case "image": this.images.set(asset.name, { qoi: bytes, ...qoiSize(bytes) }); break;
      case "audio": {
        if (!audio) break;
        if (path.endsWith("/info.json")) this.audioInfo.set(asset.name, parseAudioInfo(bytes));
        else if (path.includes(`/audio/${asset.name}/`) || path.startsWith(`audio/${asset.name}/`)) {
          const index = Number(/\/(\d+)\.wav$/.exec(path)?.[1]);
          if (!Number.isInteger(index)) throw new AssetError(`Invalid audio segment ${path}.`);
          const parts = this.audioParts.get(asset.name) ?? new Map<number, PcmAudio>();
          parts.set(index, readWav(bytes)); this.audioParts.set(asset.name, parts);
        } else this.audio.set(asset.name, readWav(bytes));
        break;
      }
      case "video": {
        const known = this.videos.get(asset.name);
        if (path === videoInfoPath(asset)) { this.videos.set(asset.name, { info: parseVideoInfo(bytes, asset.name), poster: known?.poster ?? this.pendingPosters.get(asset.name) ?? null }); this.pendingPosters.delete(asset.name); }
        else if (path === videoPosterPath(asset) && known) this.videos.set(asset.name, { info: known.info, poster: { qoi: bytes, ...qoiSize(bytes) } });
        else if (path === videoPosterPath(asset)) this.pendingPosters.set(asset.name, { qoi: bytes, ...qoiSize(bytes) });
        break;
      }
    }
    this.held.add(path);
  }

  /** Whether the file at `path` is on the shelf. */
  has(path: string): boolean {
    return this.held.has(path);
  }

  remove(path: string): void {
    this.held.delete(path);
    const image = /^images\/([^/]+)\.qoi$/.exec(path)?.[1];
    if (image !== undefined) this.images.delete(image);
    const poster = /^video\/([^/]+)\/poster\.qoi$/.exec(path)?.[1];
    const video = poster === undefined ? undefined : this.videos.get(poster);
    if (poster !== undefined) this.pendingPosters.delete(poster);
    if (poster !== undefined && video) this.videos.set(poster, { ...video, poster: null });
    const audio = /^audio\/([^/]+)\/(\d+)\.wav$/.exec(path);
    if (audio?.[1] !== undefined) this.audioParts.get(audio[1])?.delete(Number(audio[2]));
  }

  readonly audioWindow = (name: string, fromSeconds: number, toSeconds: number): PcmAudio | null => {
    const info = this.audioInfo.get(name);
    if (!info) return this.audio.get(name) ?? null;
    const first = Math.max(0, Math.floor(fromSeconds * info.sampleRate));
    const end = Math.ceil(toSeconds * info.sampleRate);
    const channels = [new Float32Array(Math.max(0, end - first)), new Float32Array(Math.max(0, end - first))];
    for (let k = 0; k < info.segments.length; k++) {
      const segment = info.segments[k];
      if (!segment || segment.first >= end || segment.first + segment.samples <= first) continue;
      const part = this.audioParts.get(name)?.get(k);
      if (!part) throw new AssetError(`audio "${name}": segment ${k} is not loaded.`);
      if (part.sampleRate !== info.sampleRate || part.channels.length !== 2 || part.channels.some((channel) => channel.length !== segment.samples)) throw new AssetError(`audio "${name}": segment ${k} has a different rate, channel count or length from its metadata.`);
      const a = Math.max(first, segment.first), b = Math.min(end, segment.first + segment.samples);
      channels.forEach((channel, c) => channel.set(part.channels[c]?.subarray(a - segment.first, b - segment.first) ?? new Float32Array(b - a), a - first));
    }
    return { sampleRate: info.sampleRate, channels, offset: first };
  };
}

export function parseAudioInfo(bytes: Uint8Array): { readonly sampleRate: number; readonly segments: ReadonlyArray<{ readonly first: number; readonly samples: number }> } {
  const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!isRecord(value) || value["sampleRate"] !== 48000 || value["channels"] !== 2 || !Array.isArray(value["segments"])) throw new AssetError("Invalid segmented audio metadata.");
  let end = 0;
  const segments = value["segments"].map((entry: unknown) => {
    if (!isRecord(entry) || entry["first"] !== end || typeof entry["samples"] !== "number" || !Number.isInteger(entry["samples"]) || entry["samples"] <= 0) throw new AssetError("Audio segments must be contiguous and have a positive sample count.");
    const segment = { first: end, samples: entry["samples"] }; end += segment.samples; return segment;
  });
  return { sampleRate: 48000, segments };
}

/** A frame needs an image that isn't here: a host loading on demand fetches `asset` and draws again. */
export class ImageNotLoaded extends AssetError {
  constructor(readonly asset: ImageAsset) {
    super(`Image "${asset.name}" is not loaded (was it declared with image() and imported?).`);
  }
}

export function imageOf(assets: LoadedAssets, asset: ImageAsset): LoadedImage {
  const image = assets.images.get(asset.name);
  if (!image) throw new ImageNotLoaded(asset);
  return image;
}

export function videoOf(assets: LoadedAssets, asset: VideoAsset): LoadedVideo {
  const video = assets.videos.get(asset.name);
  if (!video) throw new AssetError(`Video "${asset.name}" is not loaded (was it declared with video() and imported?).`);
  return video;
}

export function audioOf(assets: LoadedAssets, asset: AudioAsset): PcmAudio | null {
  return assets.audio.get(asset.name) ?? null;
}
