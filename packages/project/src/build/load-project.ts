import { filmAssets, type Asset } from "@tongue-core/film";
import { uniqueAssets } from "@tongue-core/film/model";
import { Effect } from "effect";
import { LoadError } from "../errors.ts";
import { linkBundle, type ModuleHost } from "../load/host.ts";
import { defaultOf, loadScene, type LoadedScene } from "../load/scene.ts";
import type { CompiledProject } from "./compile-project.ts";

// A compiled project, run: each scene's bundle, then the timeline's, which links the scenes.

/** A project's bundles, run: its scenes, its timeline (film.tsx's default export), and its assets. */
export interface LoadedProject {
  readonly compiled: CompiledProject;
  readonly scenes: ReadonlyArray<LoadedScene>;
  /** film.tsx's default export: the <Film>. */
  readonly film: unknown;
  /** Every asset the modules declare. */
  readonly declared: ReadonlyArray<Asset>;
  /** Every asset the film loads: the declared ones and the media its clips play. */
  readonly assets: ReadonlyArray<Asset>;
}

/** Runs a compiled project's bundles (scenes first, then the timeline, which links them). */
export const loadProject = Effect.fn("loadProject")(function* (compiled: CompiledProject, host: ModuleHost) {
  const scenes: Array<LoadedScene> = [];
  // One at a time: assets are attributed to whatever is loading while they are declared.
  for (const [id, bundle] of compiled.scenes) scenes.push(yield* loadScene(host, id, bundle));
  const linked = Object.fromEntries(scenes.map((s) => [`scene:${s.id}`, s.exports]));
  const { exports, assets: own } = yield* linkBundle(host, compiled.film, linked);
  const value = defaultOf(exports);
  const filmFile = compiled.film.entry;
  const declared = yield* Effect.try({
    try: () => uniqueAssets([...scenes.flatMap((s) => s.assets), ...own]),
    catch: (e) => new LoadError({ file: null, message: e instanceof Error ? e.message : String(e) }),
  });
  const assets = yield* Effect.try({
    try: () => filmAssets(value, declared),
    catch: (e) => new LoadError({ file: filmFile, message: `${filmFile}: ${e instanceof Error ? e.message : String(e)}` }),
  });
  const project: LoadedProject = { compiled, scenes, film: value, declared, assets };
  return project;
});
