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

export interface VideoInfo {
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
  return { width: field("width"), height: field("height"), fps: field("fps"), frames: field("frames"), duration: field("duration") };
}

/** A video's proxy, from its info.json: how to decode it, and which frames each segment holds. */
export interface ProxyInfo {
  /** The RFC 6381 codec string (avc1.64001f). */
  readonly codec: string;
  readonly width: number;
  readonly height: number;
  /** Segment k holds the video's frames [first, first + frames), in order. */
  readonly segments: ReadonlyArray<{ readonly first: number; readonly frames: number }>;
}

/** The proxy facts in a video's info.json, or null when it has no proxy. */
export function parseProxyInfo(bytes: Uint8Array): ProxyInfo | null {
  const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
  const proxy = isRecord(value) ? value["proxy"] : undefined;
  if (!isRecord(proxy)) return null;
  const codec = proxy["codec"], width = proxy["width"], height = proxy["height"], list = proxy["segments"];
  if (typeof codec !== "string" || typeof width !== "number" || typeof height !== "number" || !Array.isArray(list)) throw new AssetError("info.json: a proxy needs a codec, a size and its segments.");
  const segments = list.map((entry: unknown) => {
    const first = isRecord(entry) ? entry["first"] : undefined, frames = isRecord(entry) ? entry["frames"] : undefined;
    if (typeof first !== "number" || typeof frames !== "number") throw new AssetError("info.json: each proxy segment needs its first frame and a frame count.");
    return { first, frames };
  });
  return { codec, width, height, segments };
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
      case "audio": if (audio) this.audio.set(asset.name, readWav(bytes)); break;
      case "video": {
        const known = this.videos.get(asset.name);
        if (path === videoInfoPath(asset)) this.videos.set(asset.name, { info: parseVideoInfo(bytes, asset.name), poster: known?.poster ?? null });
        else if (path === videoPosterPath(asset) && known) this.videos.set(asset.name, { info: known.info, poster: { qoi: bytes, ...qoiSize(bytes) } });
        else if (path === videoPosterPath(asset)) throw new AssetError(`video "${asset.name}": its poster came before its info.json.`);
        break;
      }
    }
    this.held.add(path);
  }

  /** Whether the file at `path` is on the shelf. */
  has(path: string): boolean {
    return this.held.has(path);
  }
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
