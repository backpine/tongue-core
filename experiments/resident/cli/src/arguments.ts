import type { Json } from "@tongue-core/film";
import { InvalidRequest, type OpenOptions } from "../../sdk/src/index.ts";
import { Effect, Option, Schema } from "effect";
import { Argument, Flag } from "effect/cli";

// What several commands share: the film they work on, one scene of a project on its own, and where
// a build's footage is. How they become openFilm's options is here too.

export const filmArgument = Argument.String("film").pipe(
  Argument.withDescription("A film project folder (with tongue.json), a build folder (with build.json), or a film module (film.tsx)"),
);

/** One scene of a film project on its own. */
export const sceneFlag = Flag.String("scene").pipe(Flag.withDescription("One scene of a project on its own, by id"), Flag.optional);

/** The props for `--scene`, as JSON. */
export const propsFlag = Flag.String("props").pipe(
  Flag.withSchema(Schema.fromJsonString(Schema.Json)),
  Flag.withDescription("Props for --scene, as JSON (default: those of the first clip that plays it)"),
  Flag.optional,
);

/** Where a video's original file is, `<video>=<path>`, as often as there are videos to place. */
export const sourceFlag = Flag.String("source").pipe(
  Flag.withSchema(Schema.String.pipe(Schema.check(Schema.isPattern(/^[^=]+=.+$/, { expected: "<video>=<path>, such as screen=/media/screen.mp4" })))),
  Flag.withDescription("Where a video's original file is, as <video>=<path>; repeat it for each video. For a build whose footage isn't beside it"),
  Flag.atLeast(0),
);

/** `--scene`, `--props` and `--source` as openFilm's options. Props without a scene are a mistake,
 *  and so is naming the same video twice. */
export const openOptions = (flags: {
  readonly scene: Option.Option<string>;
  readonly props: Option.Option<Json>;
  readonly source: ReadonlyArray<string>;
}): Effect.Effect<OpenOptions, InvalidRequest> => {
  if (Option.isNone(flags.scene) && Option.isSome(flags.props)) {
    return Effect.fail(new InvalidRequest({ message: "--props goes with --scene: they are the props of that one scene." }));
  }
  const sources = new Map<string, string>();
  for (const entry of flags.source) {
    const at = entry.indexOf("=");
    const name = entry.slice(0, at);
    if (sources.has(name)) return Effect.fail(new InvalidRequest({ message: `--source names the video "${name}" twice.` }));
    sources.set(name, entry.slice(at + 1));
  }
  const scene = Option.map(flags.scene, (id) => (Option.isSome(flags.props) ? { id, props: flags.props.value } : { id }));
  return Effect.succeed({
    ...(Option.isSome(scene) ? { scene: scene.value } : {}),
    ...(sources.size > 0 ? { sources: Object.fromEntries(sources) } : {}),
  });
};
