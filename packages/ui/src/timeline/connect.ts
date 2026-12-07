import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { Player } from "../player/player.ts";
import type { Timeline, TimelineReadiness } from "./timeline.ts";

// A player and a timeline, joined in one registry: what the player reports (its film, the
// playhead, its state, what is on screen, what is loaded) becomes the timeline's reports, and the
// timeline's commands become calls on the player. Nothing goes the other way, so a reported
// playhead never turns into a seek. Only the player's type is imported: a timeline can be built
// (and tested) without the engine.

/** What a timeline needs of a player. */
export type PlayerPort = Pick<Player, "on" | "seek" | "play" | "pause" | "setRange" | "clearRange" | "film" | "frame" | "state" | "range" | "readiness" | "shown">
  & Partial<Pick<Player, "playbackRate" | "setPlaybackRate">>;

const readinessOf = (r: NonNullable<Player["readiness"]>): TimelineReadiness => ({
  ranges: r.ranges,
  files: r.progress.files,
  ready: r.progress.ready,
  failed: r.progress.failed,
  bytes: r.progress.bytes,
  bytesReady: r.progress.bytesReady,
  ...(r.progress.streaming ? { streaming: true } : {}),
});

/** Joins them; returns a function that parts them. */
export function connectPlayer(registry: AtomRegistry.AtomRegistry, timeline: Timeline, player: PlayerPort): () => void {
  const sync = () => {
    registry.set(timeline.doc, player.film?.doc ?? null);
    registry.set(timeline.playhead, player.frame);
    registry.set(timeline.playState, player.state);
    registry.set(timeline.playbackRate, player.playbackRate ?? 1);
    registry.set(timeline.range, player.range);
    const shown = player.shown;
    registry.set(timeline.shown, shown ? { frame: shown.frame, exact: shown.exact } : null);
    const readiness = player.readiness;
    registry.set(timeline.readiness, readiness ? readinessOf(readiness) : null);
  };
  sync();
  const offs = [
    player.on("load", sync),
    player.on("frame", (e) => registry.set(timeline.playhead, e.frame)),
    player.on("state", (e) => registry.set(timeline.playState, e.state)),
    player.on("shown", (e) => registry.set(timeline.shown, { frame: e.frame, exact: e.exact })),
    player.on("readiness", (r) => registry.set(timeline.readiness, readinessOf(r))),
    registry.subscribe(timeline.commands, (c) => {
      if (!c) return;
      const command = c.command;
      switch (command.type) {
        case "seek": return player.seek(command.frame);
        case "play": return player.play();
        case "pause": return player.pause();
        case "playbackRate": return player.setPlaybackRate?.(command.rate);
        case "range":
          player.setRange(command.from, command.to);
          return registry.set(timeline.range, player.range);
        case "clearRange":
          player.clearRange();
          return registry.set(timeline.range, null);
      }
    }),
  ];
  if (player.setPlaybackRate) offs.push(player.on("playbackRate", (e) => registry.set(timeline.playbackRate, e.rate)));
  return () => {
    for (const off of offs) off();
  };
}
