import type { PlanSummary } from "@tongue/film";
import { Effect } from "effect";
import { describeFilm, openFilm } from "./project.ts";

// Checking a film without rendering it: does it load, import and plan, and what should an agent
// look at? Problems come back as data, not failures, so a check always answers.

export interface CheckReport {
  readonly ok: boolean;
  /** What stops the film from rendering, with what to change. */
  readonly problems: ReadonlyArray<{ readonly kind: string; readonly message: string }>;
  /** What will render, but probably not as intended. */
  readonly warnings: ReadonlyArray<string>;
  readonly summary: PlanSummary | null;
  readonly text: string | null;
}

export const checkFilm = Effect.fn("checkFilm")(function* (filmPath: string) {
  return yield* openFilm(filmPath).pipe(
    Effect.map((film): CheckReport => {
      const { text, summary } = describeFilm(film);
      return { ok: true, problems: [], warnings: film.plan.warnings, summary, text };
    }),
    Effect.catchTags({
      FilmFailure: (e) => Effect.succeed<CheckReport>({ ok: false, problems: [{ kind: e.phase === "load" ? "load" : "timeline", message: e.message }], warnings: [], summary: null, text: null }),
      AssetFailure: (e) => Effect.succeed<CheckReport>({ ok: false, problems: [{ kind: "asset", message: e.message }], warnings: [], summary: null, text: null }),
    }),
  );
});
