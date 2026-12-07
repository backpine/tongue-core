import { Console, Effect } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { Name } from "./scene.ts";

export const root = Command.make("thumb").pipe(
  Command.withSharedFlags({ json: Flag.Boolean("json").pipe(Flag.withDescription("Return a JSON result for automation"), Flag.withDefault(false)) }),
  Command.withDescription("Compose and render still images from editable layers"),
);

export const pathArg = Argument.String("scene").pipe(Argument.withDescription("Scene JSON file"));
export const idArg = Argument.String("id").pipe(Argument.withSchema(Name));
export const dryRunFlag = Flag.Boolean("dry-run").pipe(Flag.withDescription("Validate and return the resulting scene without saving"), Flag.withDefault(false));
export const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);

export function task(run: () => Promise<{ message: string; [key: string]: unknown }>) {
  return Effect.gen(function* () {
    const { json } = yield* root;
    const { message, ...data } = yield* Effect.tryPromise({ try: run, catch: (error) => ({ tag: "ThumbnailError", message: messageOf(error) }) });
    yield* Console.log(json ? JSON.stringify({ ok: true, ...data }) : message);
  });
}
