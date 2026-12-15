import { rendererFlags, withRenderer } from "../renderer.ts";
import { checkFilm } from "@tongue-core/sdk";
import { Console, Effect } from "effect";
import { Command } from "effect/cli";
import { filmArgument } from "../arguments.ts";
import { wantsJson } from "../root.ts";

/** Exits 2 when the film has problems; warnings alone still pass. */
export const check = Command.make("check", { ...rendererFlags, film: filmArgument }, Effect.fn("check")(function* ({ film }) {
  const result = yield* checkFilm(film);
  if (yield* wantsJson) {
    yield* Console.log(JSON.stringify({ ok: result.ok, problems: result.problems, warnings: result.warnings, summary: result.summary }));
  } else {
    const lines = [
      ...result.problems.map((p) => `✗ ${p.kind}${p.file ? ` (${p.file})` : ""}: ${p.message}`),
      ...result.warnings.map((w) => `! ${w}`),
      result.ok ? `✓ ${result.summary ? `${result.summary.length} frames, ${result.summary.seconds.toFixed(2)} s` : "ok"}` : "",
    ];
    yield* Console.log(lines.filter(Boolean).join("\n"));
  }
  if (!result.ok) process.exitCode = 2;
}, withRenderer)).pipe(
  Command.withDescription("Check that the film builds (a project) or loads (a module), imports and plans, without rendering. Problems exit 2."),
);
