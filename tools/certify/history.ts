// Convert the original public benchmark modules into self-contained projects. Do not publish private inputs.
import { join, resolve } from "node:path";
import { Effect, FileSystem, Schema } from "effect";
import { TongueServices } from "@tongue-core/sdk";
import { runToolBytes } from "../../packages/sdk/src/tools.ts";
import { createBundle, sha, SuiteError, type Definition } from "./bundle.ts";

const Cases = Schema.Array(Schema.Struct({ id: Schema.String, dir: Schema.String, frames: Schema.Int }));
const Audit = Schema.Struct({ films: Schema.Record(Schema.String, Schema.Struct({ original: Schema.String, frames: Schema.Int })) });
const importCases = Effect.fn("certify.history")(function* (dir: string, out: string) {
  const fs = yield* FileSystem.FileSystem;
  const cases = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Cases))(yield* fs.readFileString(join(dir, "cases.json")));
  const audit = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Audit))(yield* fs.readFileString(join(dir, "phase78/results/audit.json")));
  const pins = new Set((yield* fs.readFileString(join(dir, "phase45/sources.txt"))).trim().split(/\s+/));
  const urls = new Map<string, string>();
  const raw = new Map<string, Uint8Array>();
  const projects: Definition[] = [];
  if (cases.length !== 51 || pins.size !== 11) return yield* new SuiteError({ message: "Incomplete historical inventory" });
  for (const c of cases) {
    const folder = join(dir, "films", c.dir);
    const files: Record<string, Uint8Array> = {};
    if (audit.films[c.id]?.frames !== c.frames) return yield* new SuiteError({ message: "Unknown historical case " + c.id });
    const paths = yield* fs.readDirectory(folder, { recursive: true });
    for (const path of paths.sort()) {
      if ((yield* fs.stat(join(folder, path))).type !== "File" || path === ".gitignore") continue;
      const file = yield* fs.readFile(join(folder, path));
      files[path] = file;
      if (path === "input.mp4" && sha(file) !== audit.films["hevc"]?.original)
        return yield* new SuiteError({ message: "The local HEVC input is not master 44" });
      if (path.endsWith(".ts") || path.endsWith(".tsx")) {
        const source = new TextDecoder().decode(file);
        for (const match of source.matchAll(/"(https:\/\/media\.tongue\.dev\/[^"]+)"(?=[^}]{0,340}?sha256:\s*"([a-f0-9]{64})")/g)) {
          const [, url, hash] = match;
          if (url && hash && pins.has(hash)) urls.set(hash, url);
        }
      }
    }
    projects.push({ id: c.id, frames: c.frames, width: 1920, height: 1080, fps: 30, features: ["integration"], files });
  }
  for (const hash of pins) {
    const url = urls.get(hash);
    if (!url) return yield* new SuiteError({ message: "Missing original " + hash });
    const bytes = yield* runToolBytes("curl", ["--proto", "=https", "--max-time", "90", "--retry", "2", "-fsSL", url]);
    if (sha(bytes) !== hash) return yield* new SuiteError({ message: "Source digest changed for " + hash });
    raw.set(hash, bytes);
  }
  const bundled: Definition[] = [];
  for (const project of projects) {
    const files: Record<string, string | Uint8Array> = {};
    for (const [path, original] of Object.entries(project.files)) {
      if (!/\.tsx?$/.test(path) || typeof original === "string") { files[path] = original; continue; }
      let source = new TextDecoder().decode(original);
      for (const [hash, data] of raw) {
        for (const url of [urls.get(hash), "http://127.0.0.1:19078/" + hash]) {
          if (!url || !source.includes(url)) continue;
          const file = "source-" + hash;
          source = source.replaceAll(url, file);
          files[file] = data;
        }
      }
      if (source.includes("https://media.tongue.dev") || source.includes("http://127.0.0.1:19078"))
        return yield* new SuiteError({ message: "Unresolved remote in " + project.id });
      files[path] = source;
    }
    bundled.push({ ...project, files });
  }
  return yield* createBundle(out, bundled);
});
const [dir, out] = process.argv.slice(2);
if (dir && out) console.log(await Effect.runPromise(importCases(resolve(dir), resolve(out)).pipe(Effect.provide(TongueServices.layer))));
