import { declaredAssets, type Asset, type AudioAsset, type ImageAsset, type VideoAsset } from "@tongue/film/model";
import { readWav } from "./codecs/wav.ts";
import type { PcmAudio } from "./codecs/types.ts";
import { importedPath, videoPosterPath } from "./paths.ts";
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

export function imageOf(assets: LoadedAssets, asset: ImageAsset): LoadedImage {
  const image = assets.images.get(asset.name);
  if (!image) throw new AssetError(`Image "${asset.name}" is not loaded (was it declared with image() and imported?).`);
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
