// One fresh directory per run. A failed studio cannot produce a complete report.
import { dirname, join, resolve } from "node:path";
import { platform, arch, cpus, release } from "node:os";
import { openFilm, renderVideo, TongueServices, type VideoOptions } from "@tongue-core/sdk";
import { Effect, FileSystem, Schema } from "effect";
import { createBundle, readBundle, sha, SuiteError } from "./bundle.ts";

const render = Schema.Struct({
  id: Schema.String, sha256: Schema.String, frames: Schema.Int, seconds: Schema.Number,
  width: Schema.Int, height: Schema.Int, raster: Schema.String, encoder: Schema.String,
});
export const Run = Schema.Struct({
  version: Schema.Literal(1), digest: Schema.String, build: Schema.String,
  platform: Schema.String, bun: Schema.String, results: Schema.Array(render),
});

/** Split two named fixtures to exercise worker joins. Keep other comparisons single-worker. */
export function studioWorkers(id: string, limit: number) {
  return Math.min(limit, id === "parallel" ? 4 : id === "curtain" ? 2 : 1);
}

export const run = Effect.fn("certify.run")(function* (root: string, digest: string, out: string, build: string, raster: "native" | "wasm" | "gpu" | "plan", only?: string, settings?: (id: string) => VideoOptions, concurrency = 1) {
  const fs = yield* FileSystem.FileSystem;
  const bundle = yield* readBundle(root, digest);
  const selected = bundle.cases.filter(c => only === undefined || c.id === only);
  if (!selected.length) return yield* new SuiteError({ message: "No matching studio " + only });
  yield* fs.makeDirectory(out);
  const work = join(out, "projects");
  yield* fs.makeDirectory(work);
  const results = yield* Effect.forEach(selected, Effect.fnUntraced(function* (c) {
    const dir = join(work, c.id);
    yield* fs.makeDirectory(dir);
    for (const file of Object.keys(bundle.inputs).filter(p => p.startsWith(c.id + "/"))) {
      yield* fs.makeDirectory(dirname(join(work, file)), { recursive: true });
      yield* fs.copyFile(join(root, file), join(work, file));
    }
    const film = yield* openFilm(join(dir, "film.tsx"));
    const { length, fps, width, height } = film.plan;
    if (length !== c.frames || fps !== c.fps || width !== c.width || height !== c.height)
      return yield* new SuiteError({ message: "Unexpected timeline for " + c.id });
    if (raster === "plan") {
      yield* fs.writeFileString(join(out, c.id + ".json"), JSON.stringify({ length, fps, width, height }));
      return null;
    }
    const movie = join(out, c.id + ".mp4");
    const r = yield* renderVideo(film, settings ? { ...settings(c.id), out: movie } : { out: movie, workers: 1, raster, encoder: "x264", settings: { crf: 0, threads: 1 } });
    if (r.frames !== c.frames || r.width !== c.width || r.height !== c.height || r.raster !== raster || Math.abs(r.duration - c.frames / c.fps) > 1e-6)
      return yield* new SuiteError({ message: "Unexpected output for " + c.id });
    const row = { id: c.id, sha256: sha(yield* fs.readFile(movie)), frames: r.frames, seconds: r.seconds,
      width: r.width, height: r.height, raster: r.raster, encoder: r.encoder };
    yield* fs.writeFileString(join(out, c.id + ".json"), JSON.stringify({ ...row, profile: r.profile }, null, 2));
    return row;
  }), { concurrency });
  const report: typeof Run.Type = { version: 1, digest, build, platform: [platform(), arch(), release(), cpus()[0]?.model].join(" "), bun: Bun.version, results: results.filter(r => r !== null) };
  yield* fs.writeFileString(join(out, raster === "plan" ? "plans.json" : "run.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
});

const main = Effect.gen(function* () {
  const [action, root, digest, out, build, raster = "native", only] = process.argv.slice(2);
  if (action === "pack" && root) {
    const { catalog } = yield* Effect.promise(() => import("./catalog.ts"));
    return yield* createBundle(resolve(root), catalog);
  }
  if (action !== "run" || !root || !digest || !out || !build || (raster !== "native" && raster !== "wasm" && raster !== "gpu" && raster !== "plan"))
    return yield* new SuiteError({ message: "Use pack DIR or run DIR DIGEST OUT BUILD [native|wasm|gpu|plan] [ID]" });
  const report = yield* run(resolve(root), digest, resolve(out), build, raster, only);
  if (raster === "plan") return "All selected plans matched in " + out;
  return report.results.length + " studios rendered in " + out;
});
if (import.meta.main) console.log(await Effect.runPromise(main.pipe(Effect.provide(TongueServices.layer))));
