import { listTemplates } from "../../../sdk/src/index.ts";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { report } from "../root.ts";

export const templates = Command.make("templates", {}, Effect.fn("templates")(function* () {
  const list = yield* listTemplates();
  yield* report({ templates: list }, list.map((t) => `${t.name.padEnd(14)} ${`${t.width}×${t.height}`.padEnd(10)} ${t.title}: ${t.description}`).join("\n"));
})).pipe(
  Command.withDescription("List the templates `tongue init --template` starts from."),
);
