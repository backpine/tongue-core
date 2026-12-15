import { renderer } from "./commands/renderer.ts";
import { doctor } from "./commands/doctor.ts";
import { exitCodeOf, isSdkError, TongueServices } from "@tongue-core/sdk";
import { Console, Effect, Layer } from "effect";
import { CliError, CliOutput, Command } from "effect/cli";
import { annotations } from "./commands/annotations.ts";
import { build } from "./commands/build.ts";
import { check } from "./commands/check.ts";
import { studio } from "./commands/studio.ts";
import { info } from "./commands/info.ts";
import { init } from "./commands/init.ts";
import { render } from "./commands/render.ts";
import { stills } from "./commands/stills.ts";
import { templates } from "./commands/templates.ts";
import { tongue } from "./root.ts";

// The tongue command. Exit codes: 0 ok, 2 the input is wrong (the film, an argument), 3 the
// machine is (ffmpeg, a device, a crash), 64 the command line doesn't parse. With --json, results
// are one JSON object on stdout and failures one on stderr: { ok: false, error: { tag, message } }.

export const command = tongue.pipe(Command.withSubcommands([init, templates, doctor, renderer, build, info, check, stills, render, studio, annotations]));

/** Runs the command line `args` (without the program name); resolves to the exit code. */
export const cli = (args: ReadonlyArray<string>, version: string): Effect.Effect<number> => {
  const json = args.includes("--json");
  const failed = (tag: string, message: string, code: number, details: object = {}) =>
    (json ? Console.error(JSON.stringify({ ok: false, error: { tag, message, ...details } })) : Console.error(`error: ${message}`)).pipe(Effect.as(code));
  const quietHelp = CliOutput.layer({ ...CliOutput.defaultFormatter(), formatHelpDoc: () => "" });
  return Command.runWith(command, { version, renderErrors: !json })(args).pipe(
    Effect.as(0),
    Effect.catch((error) => {
      if (isSdkError(error)) return failed(error._tag, error.message, exitCodeOf(error), error._tag === "MediaFailure" ? { asset: error.asset, source: error.source, reason: error.reason, retryable: error.retryable, ...(error.status === undefined ? {} : { status: error.status }) } : {});
      if (CliError.isCliError(error)) {
        const problems = error._tag === "ShowHelp" ? error.errors : [error];
        if (problems.length === 0) return Effect.succeed(0);
        // Without --json the parser has already printed the problem under the help.
        return json ? failed("UsageError", problems.map((p) => p.message).join("; "), 64) : Effect.succeed(64);
      }
      return failed("Unexpected", error instanceof Error ? error.message : String(error), 3);
    }),
    Effect.catchDefect((defect) => failed("Defect", defect instanceof Error ? (defect.stack ?? defect.message) : String(defect), 3)),
    Effect.provide(json ? Layer.merge(TongueServices.layer, quietHelp) : TongueServices.layer),
  );
};
