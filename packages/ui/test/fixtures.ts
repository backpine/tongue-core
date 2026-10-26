import type { ClipDoc, FilmDoc, SceneDoc, TrackDoc, TransitionDoc } from "@tongue-core/project/doc";

// film.json documents built in code, for the player's and the timeline's tests.

export const scene = (id: string, assets: SceneDoc["assets"]): SceneDoc => ({
  id, file: `scenes/${id}.tsx`, bundle: `scenes/${id}.000000000000.js`, hash: "0".repeat(64), keys: [], kit: false, assets,
  props: { type: "object", properties: { photo: { type: "string", "x-tongue-asset": "image" } }, additionalProperties: false },
});

export const sceneClip = (id: string, sceneId: string, start: number, duration: number, props: { readonly [key: string]: string } = {}): ClipDoc =>
  ({ kind: "scene", id, scene: sceneId, props, start, duration, end: start + duration, opacity: 1, origin: null });

export const imageClip = (id: string, asset: string, start: number, duration: number): ClipDoc =>
  ({ kind: "image", id, asset, fit: "cover", start, duration, end: start + duration, opacity: 1, origin: null });

export const audioClip = (id: string, asset: string, start: number, duration: number): ClipDoc =>
  ({ kind: "audio", id, asset, in: 0, out: duration / 30, speed: 1, gain: 0, fadeIn: 0, fadeOut: 0, start, duration, end: start + duration, origin: null });

export const fade = (from: string, to: string, start: number, frames: number): TransitionDoc =>
  ({ style: "fade", from, to, frames, ease: "swift", start, end: start + frames, origin: null });

export const film = (tracks: ReadonlyArray<TrackDoc>, length: number): FilmDoc => ({
  format: "tongue.film", version: 1, film: { width: 100, height: 100, fps: 30, background: "#000000", tail: 0, length },
  kit: null, kitSchema: null,
  scenes: [scene("title", [{ kind: "font", name: "inter" }]), scene("card", [{ kind: "font", name: "inter" }])],
  assets: [], tracks, warnings: [],
});
