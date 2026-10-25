import { Effect, Schema } from "effect";
import { docError, schemaProblems } from "./issues.ts";

// build.json: the entry point of a build. What made it, from which sources, and where its
// film.json is (the scene bundles are listed in film.json).

export const BUILD_FORMAT = "tongue.build";
export const BUILD_VERSION = 1;

export const BuildDoc = Schema.Struct({
  format: Schema.Literal(BUILD_FORMAT),
  version: Schema.Literal(BUILD_VERSION),
  /** The Tongue version that built it. */
  tongue: Schema.String,
  /** The project's name, from tongue.json. */
  project: Schema.String,
  /** SHA-256 of the project's code: every .ts, .tsx and .json file, path and text. */
  source: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/, { message: "a SHA-256 hash (64 hex digits)" })),
  /** film.json, relative to the build. */
  film: Schema.String,
});
export type BuildDoc = typeof BuildDoc.Type;

export const formatBuildDoc = (doc: BuildDoc): string => `${JSON.stringify(doc, null, 2)}\n`;

const decode = Schema.decodeUnknownEffect(BuildDoc);

/** build.json's text as a checked document. */
export const parseBuildDoc = Effect.fn("parseBuildDoc")(function* (text: string) {
  const json = yield* Effect.try({ try: (): unknown => JSON.parse(text), catch: (e) => docError("build.json isn't JSON", [{ path: "", message: e instanceof Error ? e.message : String(e) }]) });
  return yield* decode(json, { errors: "all" }).pipe(Effect.mapError((e) => docError("build.json isn't a version 1 build", schemaProblems(e))));
});
