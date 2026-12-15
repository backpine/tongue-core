// Portable, trusted Tongue projects. A digest from the builder pins the definitions and input bytes.
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { Effect, FileSystem, Schema } from "effect";

export class SuiteError extends Schema.TaggedError<SuiteError>()("SuiteError", { message: Schema.String }) {}
const studio = Schema.Struct({
  id: Schema.String, features: Schema.Array(Schema.String),
  width: Schema.Int, height: Schema.Int, fps: Schema.Int, frames: Schema.Int,
});
export type Studio = typeof studio.Type;
export interface Definition extends Studio {
  readonly files: Readonly<Record<string, string | Uint8Array>>;
}
const Manifest = Schema.Struct({
  version: Schema.Literal(1), cases: Schema.Array(studio),
  inputs: Schema.Record(Schema.String, Schema.String),
});
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Manifest));
export const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
export const identifier = /^[a-z][a-z0-9-]{0,79}$/;
const safeName = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
export function validateCases(cases: ReadonlyArray<Studio>): string | undefined {
  if (!cases.length || new Set(cases.map(c => c.id)).size !== cases.length) return "Expected unique studio IDs and at least one studio";
  for (const c of cases) {
    if (!identifier.test(c.id) || !c.features.length || c.features.some(f => !identifier.test(f)) ||
      ![c.frames, c.fps, c.width, c.height].every(n => Number.isSafeInteger(n) && n > 0))
      return "Invalid studio declaration: " + c.id;
  }
  return undefined;
}
export const createBundle = Effect.fn("certify.bundle")(function* (dir: string, definitions: ReadonlyArray<Definition>) {
  const fs = yield* FileSystem.FileSystem;
  const error = validateCases(definitions);
  if (error) return yield* new SuiteError({ message: error });
  yield* fs.makeDirectory(dir);
  const inputs: Record<string, string> = {};
  const cases: Studio[] = [];
  for (const { files, ...spec } of definitions) {
    cases.push(spec);
    yield* fs.makeDirectory(join(dir, spec.id));
    if (!Object.hasOwn(files, "film.tsx")) return yield* new SuiteError({ message: "Missing film.tsx for " + spec.id });
    for (const [name, content] of Object.entries({ ...files, "package.json": '{"private":true,"type":"module"}' }).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
      if (!name.split("/").every(p => safeName.test(p))) return yield* new SuiteError({ message: "Invalid filename " + name });
      const key = spec.id + "/" + name;
      const bytes = typeof content === "string" ? Buffer.from(content) : content;
      inputs[key] = sha(bytes);
      yield* fs.makeDirectory(dirname(join(dir, key)), { recursive: true });
      yield* fs.writeFile(join(dir, key), bytes);
    }
  }
  const json = JSON.stringify({ version: 1, cases, inputs }, null, 2) + "\n";
  yield* fs.writeFileString(join(dir, "manifest.json"), json);
  return sha(json);
});

export const readBundle = Effect.fn("certify.readBundle")(function* (dir: string, digest: string) {
  const fs = yield* FileSystem.FileSystem;
  const json = yield* fs.readFileString(join(dir, "manifest.json"));
  if (sha(json) !== digest) return yield* new SuiteError({ message: "Wrong suite digest" });
  const manifest = yield* decode(json);
  const error = validateCases(manifest.cases);
  if (error) return yield* new SuiteError({ message: error });
  for (const spec of manifest.cases) {
    if (!manifest.inputs[spec.id + "/film.tsx"]) return yield* new SuiteError({ message: "Missing film for " + spec.id });
  }
  for (const [key, hash] of Object.entries(manifest.inputs)) {
    const parts = key.split("/");
    if (parts.length < 2 || !parts.every(p => safeName.test(p))) return yield* new SuiteError({ message: "Invalid path " + key });
    if (sha(yield* fs.readFile(join(dir, key))) !== hash) return yield* new SuiteError({ message: "Input changed: " + key });
  }
  return manifest;
});
