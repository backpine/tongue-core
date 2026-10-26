import type { Json } from "@tongue-core/film";
import { InvalidRequest, type OpenOptions } from "@tongue-core/sdk";
import { Effect, Option } from "effect";

/** `--scene` and `--props` as openFilm's options; props without a scene are a mistake. */
export const sceneOptions = (scene: Option.Option<string>, props: Option.Option<Json>): Effect.Effect<OpenOptions, InvalidRequest> => {
  if (Option.isNone(scene)) {
    return Option.isSome(props) ? Effect.fail(new InvalidRequest({ message: "--props goes with --scene: they are the props of that one scene." })) : Effect.succeed({});
  }
  return Effect.succeed({ scene: Option.isSome(props) ? { id: scene.value, props: props.value } : { id: scene.value } });
};
