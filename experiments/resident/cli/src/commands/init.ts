import { initProject } from "../../../sdk/src/index.ts";
import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { report } from "../root.ts";

// `tongue init`: a new film project from a template, in a new or empty folder.

export const init = Command.make("init", {
  dir: Argument.String("dir").pipe(Argument.withDescription("The folder for the project (new or empty; default: here)"), Argument.withDefault(".")),
  template: Flag.String("template").pipe(Flag.withDescription("A template's name (`tongue templates` lists them) or a template folder"), Flag.withDefault("blank")),
  name: Flag.String("name").pipe(Flag.withDescription("The project's name (default: from the folder's)"), Flag.optional),
}, Effect.fn("init")(function* ({ dir, template, name }) {
  const made = yield* initProject(dir, { template, ...Option.match(name, { onNone: () => ({}), onSome: (n) => ({ name: n }) }) });
  yield* report(made, [
    `Made ${made.name} in ${made.root} from the ${made.template.name} template (${made.template.width}×${made.template.height}, ${made.template.fps} fps):`,
    ...made.files.map((f) => `  ${f}`),
    `Next: tongue stills ${dir} --sheet, then tongue render ${dir}`,
  ].join("\n"));
})).pipe(
  Command.withDescription("Start a film project from a template: film.tsx, scenes/, assets and tongue.json, ready to build."),
);
