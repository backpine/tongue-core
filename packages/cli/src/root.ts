import { Console, Effect } from "effect";
import { Command, Flag } from "effect/cli";

// The root command and what every subcommand shares: --json, and how results are printed.

export const tongue = Command.make("tongue").pipe(
  Command.withSharedFlags({
    json: Flag.Boolean("json").pipe(Flag.withDescription("Print one JSON object instead of text (for agents)"), Flag.withDefault(false)),
  }),
  Command.withDescription("Make videos with code: plan, check, preview and render Tongue films."),
);

/** Whether this run prints JSON. */
export const wantsJson = Effect.map(tongue, (root) => root.json);

/** Prints a command's result: `{ ok: true, …value }` with --json, else the text. */
export const report = Effect.fn("report")(function* (value: object, text: string) {
  yield* Console.log((yield* wantsJson) ? JSON.stringify({ ok: true, ...value }) : text);
});

/** A note for people (progress, hints) on stderr; silent with --json. */
export const note = Effect.fn("note")(function* (text: string) {
  if (!(yield* wantsJson)) yield* Console.error(text);
});
