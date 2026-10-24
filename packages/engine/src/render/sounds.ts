import { trackAt, type ClipPlan, type FilmPlan } from "@tongue/film/model";
import type { LoadedAssets } from "../assets/store.ts";
import type { ClipAudio } from "../audio/mix.ts";
import { evaluate, type SoundEvent } from "../evaluate/evaluate.ts";
import { contentOf } from "./compose.ts";

// What a film sounds like, apart from the mixing itself: the sounds its scenes ask for (key clicks
// as text is typed, mouse clicks), and its audio clips as the mixer plays them.

/** Every key and click the film's scenes make, in film frames, in order. */
export function collectSounds(plan: FilmPlan): ReadonlyArray<SoundEvent> {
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
  for (const track of plan.tracks) {
    if (track.kind !== "visual") continue;
    for (let f = 0; f < plan.length; f++) {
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
export function audioClips(plan: FilmPlan, assets: LoadedAssets): ReadonlyArray<ClipAudio> {
  return plan.tracks.filter((t) => t.kind === "audio").flatMap((t) => t.clips).flatMap((clip): ReadonlyArray<ClipAudio> => {
    const s = clip.source;
    if (s.kind !== "audio") return [];
    const pcm = assets.audio.get(s.asset.name);
    return pcm ? [{ pcm, start: clip.start, end: clip.end, in: s.in, speed: s.speed, gain: s.gain, fadeIn: s.fadeIn, fadeOut: s.fadeOut }] : [];
  });
}
