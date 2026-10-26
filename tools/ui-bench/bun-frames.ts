// A build's frames and soundtrack in Bun, as the player makes them: what the browser checks
// compare with. Video frames come from the build's proxies (proxy-frames.ts).
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { audioClips, collectSounds, FilmRenderer, loadAssets, mixWindow, SOUND_SECONDS } from "@tongue-core/engine";
import { planFilmDoc } from "@tongue-core/project/doc";
import { openBuild } from "@tongue-core/project/load";
import { Effect } from "effect";
import { ProxyFrames } from "./proxy-frames.ts";

/** A build folder opened in Bun: its plan, and its assets (audio decoded when asked). */
export async function bunFilm(dist: string, audio: boolean) {
  const opened = await Effect.runPromise(openBuild((path) => readFile(join(dist, path), "utf8"), { load: async (bundle) => { const m: unknown = await import(pathToFileURL(join(dist, bundle.path)).href); return m; } }));
  const plan = await Effect.runPromise(planFilmDoc(opened.doc, opened.scenes));
  const assets = await loadAssets(plan.assets, async (path) => new Uint8Array(readFileSync(join(dist, "assets", path))), { audio });
  return { plan, assets };
}

/** SHA-256 of frames' RGBA at a scale. */
export async function bunFrameHashes(dist: string, frames: ReadonlyArray<number>, scale: number): Promise<ReadonlyArray<string>> {
  const { plan, assets } = await bunFilm(dist, false);
  const renderer = await FilmRenderer.create(plan, assets);
  const video = new ProxyFrames(join(dist, "assets"));
  return frames.map((frame) => {
    video.prefetch(renderer.displayList(frame, { scale, video }).videoFrames);
    renderer.render(frame, { scale, video });
    return new Bun.CryptoHasher("sha256").update(renderer.rgba8()).digest("hex");
  });
}

/** SHA-256 of the soundtrack (left, then right) between two frames, mixed as a player does. */
export async function bunMixHash(dist: string, from: number, to: number): Promise<string> {
  const { plan, assets } = await bunFilm(dist, true);
  const pad = Math.ceil(SOUND_SECONDS * plan.fps) + 1;
  const out = mixWindow({ fps: plan.fps, clips: audioClips(plan, assets), sounds: collectSounds(plan, { from: Math.max(0, from - pad), to }), from, to });
  const hasher = new Bun.CryptoHasher("sha256");
  for (const c of out.channels) hasher.update(new Uint8Array(c.buffer, c.byteOffset, c.byteLength));
  return hasher.digest("hex");
}
