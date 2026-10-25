import { Schema } from "effect";
import { Argument, Flag } from "effect/cli";

export const filmArgument = Argument.String("film").pipe(Argument.withDescription("A film project folder (with tongue.json), or a film module (film.tsx)"));

/** One scene of a film project on its own. */
export const sceneFlag = Flag.String("scene").pipe(Flag.withDescription("One scene of a project on its own, by id"), Flag.optional);

/** The props for `--scene`, as JSON. */
export const propsFlag = Flag.String("props").pipe(
  Flag.withSchema(Schema.fromJsonString(Schema.Json)),
  Flag.withDescription("Props for --scene, as JSON (default: those of the first clip that plays it)"),
  Flag.optional,
);
