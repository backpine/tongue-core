import type { Asset, VideoAsset } from "@tongue/film/model";

// Where each asset lives once imported (relative to the imported-assets folder). The SDK's import
// step writes these; the engine reads them, wherever it runs.

export function importedPath(asset: Asset): string {
  switch (asset.kind) {
    case "font": return `fonts/${asset.name}.ttf`;
    case "image": return `images/${asset.name}.qoi`;
    case "audio": return `audio/${asset.name}.wav`;
    case "video": return videoInfoPath(asset);
  }
}

/** A video's facts (size, frame rate, length): `{ width, height, fps, frames, duration }`. */
export const videoInfoPath = (asset: VideoAsset): string => `video/${asset.name}/info.json`;
/** A frame from the middle of the video, shown wherever its frames can't be decoded. */
export const videoPosterPath = (asset: VideoAsset): string => `video/${asset.name}/poster.qoi`;
