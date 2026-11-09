import { trackAt, type ClipPlan, type FilmPlan } from "@tongue-core/film/model";
import type { LoadedAssets } from "../assets/store.ts";
import type { ClipAudio } from "../audio/mix.ts";
import { evaluate, type SoundEvent } from "../evaluate/evaluate.ts";
import { contentOf } from "./compose.ts";

// What a film sounds like, apart from the mixing itself: the sounds its scenes ask for (key clicks
// as text is typed, mouse clicks), and its audio clips as the mixer plays them.

/** Every key and click the film's scenes make, in film frames, in order: in the whole film, or in
 *  frames [from, to) (a player mixing a few seconds at a time). */
export function collectSounds(plan: FilmPlan, range?: { readonly from: number; readonly to: number }): ReadonlyArray<SoundEvent> {
  const seen = new Map<string, SoundEvent>();
  const visit = (clip: ClipPlan, local: number) => {
    const content = contentOf(clip);
    if (!content) return;
    const env = { fps: plan.fps, width: plan.width, height: plan.height, soundWindow: 1, videoFrame: () => 0 };
    for (const sound of evaluate(content, local, env).controls.sounds) {
      const at = clip.start + sound.at;
      seen.set(`${sound.kind}@${at.toFixed(4)}`, { kind: sound.kind, at });
    }
  };
  const first = Math.max(0, Math.floor(range?.from ?? 0)), end = Math.min(plan.length, Math.ceil(range?.to ?? plan.length));
  for (const track of plan.tracks) {
    if (track.kind !== "visual") continue;
    for (let f = first; f < end; f++) {
      const state = trackAt(track, f);
      if (state.kind === "clip") visit(state.clip, state.local);
      else if (state.kind === "transition") {
        visit(state.from, state.fromLocal);
        visit(state.to, state.toLocal);
      }
    }
  }
  return [...seen.values()].sort((a, b) => a.at - b.at);
}

/** The film's audio clips with their decoded audio (clips whose audio isn't loaded are left out). */
export function audioClips(plan: FilmPlan, assets: LoadedAssets, range?: { readonly from: number; readonly to: number }): ReadonlyArray<ClipAudio> {
  return plan.tracks.filter((t) => t.kind === "audio").flatMap((t) => t.clips).flatMap((clip): ReadonlyArray<ClipAudio> => {
    const s = clip.source;
    if (s.kind !== "audio") return [];
    if (range && (clip.end <= range.from || clip.start >= range.to)) return [];
    const from = range ? s.in + Math.max(0, (range.from - clip.start) / plan.fps) * s.speed : s.in;
    const to = range ? s.in + Math.min(clip.duration / plan.fps, (range.to - clip.start) / plan.fps) * s.speed : s.out;
    const pcm = assets.audioWindow?.(s.asset.name, Math.max(s.in, from - 0.2 * s.speed), to + 0.2 * s.speed) ?? assets.audio.get(s.asset.name);
    return pcm ? [{ pcm, start: clip.start, end: clip.end, in: s.in, speed: s.speed, gain: s.gain, fadeIn: s.fadeIn, fadeOut: s.fadeOut }] : [];
  });
}
