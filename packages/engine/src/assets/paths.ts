import type { Asset } from "@tongue-core/film/model";

// Where each asset lives once imported (relative to the imported-assets folder). The SDK's import
// step writes these; the engine reads them, wherever it runs. Only an asset's kind and name matter,
// so a player can find the files for film.json's references (which are just that).

/** An asset as far as its files go: what it is and what it's called. */
export type AssetKey = Pick<Asset, "kind" | "name">;

export function importedPath(asset: AssetKey): string {
  switch (asset.kind) {
    case "font": return `fonts/${asset.name}.ttf`;
    case "image": return `images/${asset.name}.qoi`;
    case "audio": return `audio/${asset.name}.wav`;
    case "video": return videoInfoPath(asset);
  }
}

/** A video's facts (size, frame rate, length): `{ width, height, fps, frames, duration }`. */
export const videoInfoPath = (asset: { readonly name: string }): string => `video/${asset.name}/info.json`;
/** A frame from the middle of the video, shown wherever its frames can't be decoded. */
export const videoPosterPath = (asset: { readonly name: string }): string => `video/${asset.name}/poster.qoi`;

/** Seconds of video in each proxy segment, and between its keyframes. A frame at `t` seconds into
 *  a video is in segment ⌊t / 4⌋ (give or take a frame at the edges); decoding it starts at most
 *  half a second before it (a jump decodes at most 15 frames at 30 fps). */
export const PROXY_SEGMENT_SECONDS = 4;
export const PROXY_KEYFRAME_SECONDS = 0.5;

/** The folder of a video's proxy: H.264 in MP4 segments, small enough to decode while scrubbing. */
export const videoProxyDir = (asset: { readonly name: string }): string => `video/${asset.name}/proxy/`;
/** One segment of a video's proxy. */
export const videoProxyPath = (asset: { readonly name: string }, segment: number): string => `${videoProxyDir(asset)}${String(segment).padStart(5, "0")}.mp4`;

/** Every imported file an asset always is: a video is its facts and its poster (its proxy, when
 *  it has one, is in videoProxyDir, a segment at a time). */
export const importedFiles = (asset: AssetKey): ReadonlyArray<string> =>
  asset.kind === "video" ? [videoInfoPath(asset), videoPosterPath(asset)] : [importedPath(asset)];
