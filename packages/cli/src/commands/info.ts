import { rendererFlags, withRenderer } from "../renderer.ts";
import { describeFilm, openFilm } from "@tongue-core/sdk";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { filmArgument } from "../arguments.ts";
import { report } from "../root.ts";

export const info = Command.make("info", { ...rendererFlags, film: filmArgument }, Effect.fn("info")(function* ({ film }) {
  const opened = yield* openFilm(film);
  const { text, summary } = describeFilm(opened);
  const { imported, skipped } = opened.imported;
  const assets = imported.length ? `\nImported ${imported.length} asset(s): ${imported.join(", ")}` : "";
  yield* report({ film: opened.project.film, summary, assets: { imported, unchanged: skipped.length } }, `${text}${assets}`);
}, withRenderer)).pipe(
  Command.withDescription("Import the film's assets and print its timeline: tracks, clips, transitions, times."),
);
