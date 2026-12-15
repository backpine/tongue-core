import { listAnnotations, reviewAnnotation, type Annotation } from "../../../sdk/src/index.ts";
import { Effect } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { report } from "../root.ts";

const project = Flag.String("project").pipe(Flag.withDefault("."), Flag.withDescription("Project folder (default: here)"));
const id = Argument.Int("id");
const describe = (note: Annotation) =>
  `#${note.id} [${note.status}] frame ${note.frame} · ${note.track ?? "Timeline"}\n${note.text}${note.response ? `\nResponse: ${note.response}` : ""}`;
const show = (annotation: Annotation) => report({ annotation }, describe(annotation));

const list = Command.make("list", { project }, Effect.fn("list")(function* ({ project }) {
  const annotations = yield* listAnnotations(project);
  yield* report({ annotations }, annotations.map(describe).join("\n\n") || "No annotations.");
})).pipe(Command.withDescription("List all annotations in frame order."));

const read = Command.make("read", { project, id }, Effect.fn("read")(function* ({ project, id }) {
  yield* show(yield* reviewAnnotation(project, { type: "read", id }));
})).pipe(Command.withDescription("Read one annotation and its response."));

const address = Command.make("address", { project, id, response: Argument.String("response") },
  Effect.fn("address")(function* ({ project, id, response }) {
    yield* show(yield* reviewAnnotation(project, { type: "address", id, response }));
  })).pipe(Command.withDescription("Record how you addressed an annotation."));

const close = Command.make("close", { project, id }, Effect.fn("close")(function* ({ project, id }) {
  yield* show(yield* reviewAnnotation(project, { type: "close", id }));
})).pipe(Command.withDescription("Close an addressed annotation."));

export const annotations = Command.make("annotations").pipe(
  Command.withDescription("Review and resolve local Studio annotations."),
  Command.withSubcommands([list, read, address, close]),
);
