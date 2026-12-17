import type { PlanSummary } from "@tongue-core/film";
import { Effect } from "effect";
import { describeFilm, openFilm, type OpenOptions } from "./project.ts";

// Checking a film without rendering it: does it build (a project) or load (a module), import and
// plan, and what should an agent look at? Problems come back as data, not failures, so a check
// always answers, and each names its file when it has one.

export interface CheckProblem {
  /** layout, compile, load, timeline, doc (film.json), asset. */
  readonly kind: string;
  readonly file: string | null;
  readonly message: string;
}

export interface CheckReport {
  readonly ok: boolean;
  /** What stops the film from rendering, with what to change. */
  readonly problems: ReadonlyArray<CheckProblem>;
  /** What will render, but probably not as intended. */
  readonly warnings: ReadonlyArray<string>;
  readonly summary: PlanSummary | null;
  readonly text: string | null;
}

const failed = (problems: ReadonlyArray<CheckProblem>): CheckReport => ({ ok: false, problems, warnings: [], summary: null, text: null });

export const checkFilm = Effect.fn("checkFilm")(function* (path: string, options: OpenOptions = {}) {
  return yield* openFilm(path, options).pipe(
    Effect.map((film): CheckReport => {
      const { text, summary } = describeFilm(film);
      return { ok: true, problems: [], warnings: film.plan.warnings, summary, text };
    }),
    Effect.catchTags({
      FilmFailure: (e) => Effect.succeed(failed([{ kind: e.phase === "load" ? "load" : "timeline", file: e.film, message: e.message }])),
      AssetFailure: (e) => Effect.succeed(failed([{ kind: "asset", file: null, message: e.message }])),
      MediaFailure: (e) => Effect.succeed(failed([{ kind: "asset", file: null, message: e.message }])),
      LayoutError: (e) => Effect.succeed(failed(e.problems.map((p) => ({ kind: "layout", file: p.file, message: p.message })))),
      CompileError: (e) => Effect.succeed(failed([{ kind: "compile", file: e.line === null ? e.file : `${e.file}:${e.line}`, message: e.message }])),
      LoadError: (e) => Effect.succeed(failed([{ kind: "load", file: e.file, message: e.message }])),
      TimelineError: (e) => Effect.succeed(failed([{ kind: "timeline", file: null, message: e.message }])),
      DocError: (e) => Effect.succeed(failed([{ kind: "doc", file: "film.json", message: e.message }])),
    }),
  );
});
