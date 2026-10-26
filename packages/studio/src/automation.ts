import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { Player } from "@tongue-core/ui/player";
import type { PlayState, Timeline } from "@tongue-core/ui/timeline";

// The studio, driven from outside: what an agent or a check reads and does through window.tongueStudio.
// The same intents a person's clicks and keys send (through the timeline), and what the studio shows.

export interface StudioHandle {
  readonly frame: () => number;
  readonly state: () => PlayState;
  readonly film: () => { readonly project: string; readonly length: number; readonly fps: number; readonly clips: number } | null;
  /** Every file loaded, and the frame on screen exact. */
  readonly settled: () => boolean;
  readonly seek: (frame: number) => void;
  readonly play: () => void;
  readonly pause: () => void;
  readonly select: (id: string) => void;
  readonly selection: () => ReadonlyArray<string>;
  /** SHA-256 of a frame's RGBA at a scale, drawn by the player. */
  readonly hash: (frame: number, scale: number) => Promise<string>;
}

declare global {
  interface Window {
    tongueStudio?: StudioHandle;
  }
}

export function studioHandle(registry: AtomRegistry.AtomRegistry, timeline: Timeline, player: Player): StudioHandle {
  return {
    frame: () => registry.get(timeline.playhead),
    state: () => registry.get(timeline.playState),
    film: () => {
      const f = player.film;
      return f ? { project: f.build.project, length: f.doc.film.length, fps: f.doc.film.fps, clips: registry.get(timeline.model)?.clips.size ?? 0 } : null;
    },
    // Against the player's own playhead: it moves the moment a seek is asked for, while the timeline
    // hears of it on the next tick, so a seek just made isn't mistaken for one already shown.
    settled: () => {
      const r = registry.get(timeline.readiness), shown = registry.get(timeline.shown);
      return r !== null && r.ready + r.failed === r.files && shown !== null && shown.exact && shown.frame === player.frame && registry.get(timeline.playhead) === player.frame;
    },
    seek: (frame) => registry.set(timeline.commands, { type: "seek", frame }),
    play: () => registry.set(timeline.commands, { type: "play" }),
    pause: () => registry.set(timeline.commands, { type: "pause" }),
    select: (id) => registry.set(timeline.selection, { type: "select", id }),
    selection: () => [...registry.get(timeline.selection).ids],
    hash: async (frame, scale) => {
      const { rgba } = await player.pixels(frame, scale);
      const copy = new Uint8Array(rgba.length);
      copy.set(rgba);
      const digest = await crypto.subtle.digest("SHA-256", copy);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    },
  };
}
