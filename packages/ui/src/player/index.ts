// @tongue-core/ui/player: a film's player, without React or Effect. It opens a build from wherever it is
// served (build.json, film.json, the scene bundles, then the asset files frames need), draws exact
// frames with the engine in Web Workers, and plays them with the soundtrack. The worker script is
// @tongue-core/ui/player/worker; bundle it and pass its URL.

export { createPlayer, type Player, type PlayerOptions, type PlayerEvents, type PlayerEvent, type Readiness, type Shown, type LoadedFilm, type Pixels, type Mix } from "./player.ts";
export { Cancelled, type FrameResult } from "./pool.ts";
export { openSource, buildBase, SourceError, type BuildSource, type OpenedSource } from "./source.ts";
export { FilmNeeds, type Span, type Range } from "./needs.ts";
export { AssetLoader, type AssetFileInfo, type AssetStatus, type AssetProgress, type FetchBytes } from "./assets.ts";
export { FrameCache, type Cached, type Closable } from "./frames.ts";
export { Transport, type PlayState, type TickInput, type TickResult } from "./transport.ts";
export { wantedFrames, bufferedAhead, startBuffer, clockFrame, clampFrame, type Scales, type Want, type Situation } from "./schedule.ts";
export { BUDGETS, type Budgets } from "../budgets.ts";
