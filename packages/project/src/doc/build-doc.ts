import { Effect, Schema } from "effect";
import { docError, schemaProblems } from "./issues.ts";
import { MediaOriginal, MediaPath, MediaUrl } from "../media/media.ts";

// build.json: the entry point of a build. What made it, from which sources, where its film.json is
// (the scene bundles are listed in film.json), and the imported asset files it needs, with their
// sizes and hashes: what a player loads, shows progress for, and caches by.

export const BUILD_FORMAT = "tongue.build";
export const BUILD_VERSION = 2;

const HASH = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/, { message: "a SHA-256 hash (64 hex digits)" }));

/** One imported asset file: fonts/inter.ttf, images/dusk.qoi, video/aurora/info.json… */
export const AssetFile = Schema.Struct({
  /** Relative to the build's assets folder. */
  path: MediaPath,
  bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** SHA-256 of the file, hex. */
  hash: HASH,
  /** Absent for a file packaged in the build. */
  url: Schema.optionalKey(MediaUrl),
});
export type AssetFile = typeof AssetFile.Type;

export const BuildDoc = Schema.Struct({
  format: Schema.Literal(BUILD_FORMAT),
  version: Schema.Literals([1, BUILD_VERSION]),
  /** The Tongue version that built it. */
  tongue: Schema.String,
  /** The project's name, from tongue.json. */
  project: Schema.String,
  /** SHA-256 of the project's code: every .ts, .tsx and .json file, path and text. */
  source: HASH,
  /** film.json, relative to the build. */
  film: Schema.String,
  /** The imported asset files the film loads: where they are (relative to the build), and each one. */
  assets: Schema.Struct({ dir: Schema.String, files: Schema.Array(AssetFile) }),
  /** Pinned remote originals: enough to render a build on another machine. */
  originals: Schema.optionalKey(Schema.Array(MediaOriginal)),
});
export type BuildDoc = typeof BuildDoc.Type;

export const formatBuildDoc = (doc: BuildDoc): string => `${JSON.stringify(doc, null, 2)}\n`;

const decode = Schema.decodeUnknownEffect(BuildDoc);

/** build.json's text as a checked document. */
export const parseBuildDoc = Effect.fn("parseBuildDoc")(function* (text: string) {
  const json = yield* Effect.try({ try: (): unknown => JSON.parse(text), catch: (e) => docError("build.json isn't JSON", [{ path: "", message: e instanceof Error ? e.message : String(e) }]) });
  const doc = yield* decode(json, { errors: "all" }).pipe(Effect.mapError((e) => docError("build.json isn't a supported build", schemaProblems(e))));
  if (doc.version === 1 && (doc.originals !== undefined || doc.assets.files.some((file) => file.url !== undefined))) return yield* docError("Remote assets require build format version 2", []);
  const paths = new Set<string>();
  for (const file of doc.assets.files) {
    if (paths.has(file.path)) return yield* docError("build.json has duplicate asset paths", [{ path: file.path, message: "duplicate asset file" }]);
    paths.add(file.path);
  }
  const originals = new Set<string>();
  for (const original of doc.originals ?? []) {
    const key = `${original.kind}:${original.name}`;
    if (originals.has(key)) return yield* docError("build.json has duplicate original identities", [{ path: "originals", message: key }]);
    originals.add(key);
  }
  return doc;
});
