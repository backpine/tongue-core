import { isScene, type Asset, type SceneDefinition } from "@tongue-core/film";
import { Effect, Predicate } from "effect";
import { LoadError } from "../errors.ts";
import { linkBundle, type BundleCode, type ModuleHost } from "./host.ts";

// A scene from its bundle: the bundle's default export must be the scene its file is named for.

export interface LoadedScene {
  readonly id: string;
  readonly bundle: BundleCode;
  /** What the bundle exports; its default is `scene`. */
  readonly exports: unknown;
  readonly scene: SceneDefinition;
  /** The assets its modules declare. */
  readonly assets: ReadonlyArray<Asset>;
}

/** A module's default export. */
export const defaultOf = (exports: unknown): unknown => (Predicate.hasProperty(exports, "default") ? exports.default : undefined);

/** Loads a scene's bundle and checks it exports the scene its file is named for. */
export const loadScene = Effect.fn("loadScene")(function* (host: ModuleHost, id: string, bundle: BundleCode) {
  const { exports, assets } = yield* linkBundle(host, bundle);
  const scene = defaultOf(exports);
  if (!isScene(scene)) return yield* new LoadError({ file: bundle.entry, message: `${bundle.entry} must export a scene by default: export default scene({ name: "${id}", … }).` });
  if (scene.name !== id) return yield* new LoadError({ file: bundle.entry, message: `${bundle.entry} exports scene "${scene.name}"; a scene is named for its file, so name it "${id}".` });
  const loaded: LoadedScene = { id, bundle, exports, scene, assets };
  return loaded;
});

