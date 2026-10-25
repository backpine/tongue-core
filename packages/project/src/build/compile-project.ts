import { Effect, Schema } from "effect";
import { CompileError, LayoutError, type Problem } from "../errors.ts";
import { bundleOf, type Bundle } from "./bundle.ts";
import { compileModule, type CompiledModule } from "./compile.ts";
import { sha256 } from "../hash.ts";
import { byText } from "../order.ts";
import { FILM_FILE, isProblem, normalizePath, PROJECT_FILE, ProjectManifest, roleOf, type FileRole, type ProjectFiles } from "./layout.ts";

// A project compiled: its files checked against the project's shape, every module compiled, and
// a bundle per scene plus one for the timeline. Pure: the same files give the same bundles, byte
// for byte, wherever this runs.

export interface CompiledProject {
  readonly manifest: ProjectManifest;
  readonly modules: ReadonlyMap<string, CompiledModule>;
  /** Each scene's bundle, by scene id, in id order. */
  readonly scenes: ReadonlyMap<string, Bundle>;
  /** film.tsx's bundle: it links the scene bundles. */
  readonly film: Bundle;
  /** SHA-256 of every code file, path and text: what the build was made from. */
  readonly source: string;
}

const decodeManifest = Schema.decodeUnknownEffect(ProjectManifest);

const layoutError = (problems: ReadonlyArray<Problem>) =>
  new LayoutError({ problems, message: `The project isn't in the shape of a film project:\n${problems.map((p) => `  ${p.file ? `${p.file}: ` : ""}${p.message}`).join("\n")}` });

export const compileProject = Effect.fn("compileProject")(function* (files: ProjectFiles) {
  const problems: Array<Problem> = [];
  const roles = new Map<string, FileRole>();
  const texts = new Map<string, string>();
  for (const [raw, text] of files) {
    const path = normalizePath(raw);
    if (path === null) { problems.push({ file: raw, message: `"${raw}" isn't a path inside the project.` }); continue; }
    const role = roleOf(path);
    if (isProblem(role)) { problems.push(role); continue; }
    if (role.kind === "ignored") continue;
    roles.set(path, role);
    texts.set(path, text);
  }
  if (!roles.has(PROJECT_FILE)) problems.push({ file: PROJECT_FILE, message: "There is no tongue.json: a film project starts with one (`tongue init` writes it)." });
  if (!roles.has(FILM_FILE)) problems.push({ file: FILM_FILE, message: "There is no film.tsx: the timeline, whose default export is <Film>." });
  const sceneIds = [...roles.values()].flatMap((r) => (r.kind === "scene" ? [r.id] : [])).sort();
  if (sceneIds.length === 0) problems.push({ file: "scenes", message: "There are no scenes: add scenes/<id>.tsx, each exporting scene({ name: \"<id>\", … })." });
  if (problems.length > 0) return yield* layoutError(problems);

  const manifestText = texts.get(PROJECT_FILE) ?? "";
  const manifestJson = yield* Effect.try({ try: (): unknown => JSON.parse(manifestText), catch: (e) => new CompileError({ file: PROJECT_FILE, line: null, message: `tongue.json isn't valid JSON: ${e instanceof Error ? e.message : String(e)}` }) });
  const manifest = yield* decodeManifest(manifestJson).pipe(Effect.mapError((e) => layoutError([{ file: PROJECT_FILE, message: `tongue.json: ${e.message}` }])));

  const modules = new Map<string, CompiledModule>();
  for (const [path, role] of [...roles].sort(([a], [b]) => byText(a, b))) {
    if (role.kind === "project") continue;
    const compiled = yield* Effect.try({
      try: () => compileModule(path, texts.get(path) ?? "", roles),
      catch: (e) => (e instanceof CompileError ? e : new CompileError({ file: path, line: null, message: e instanceof Error ? e.message : String(e) })),
    });
    problems.push(...compiled.problems);
    modules.set(path, compiled.module);
  }
  if (problems.length > 0) return yield* layoutError(problems);

  const scenes = new Map<string, Bundle>();
  for (const id of sceneIds) {
    scenes.set(id, yield* Effect.promise(() => bundleOf(`scenes/${id}.tsx`, modules, { dir: "scenes/", stem: id, describe: `scene "${id}"` })));
  }
  const film = yield* Effect.promise(() => bundleOf(FILM_FILE, modules, { dir: "", stem: "film", describe: "the timeline" }));
  const source = yield* Effect.promise(() => sha256([...texts].sort(([a], [b]) => byText(a, b)).map(([path, text]) => `${path}\0${text}`).join("\0")));
  const compiled: CompiledProject = { manifest, modules, scenes, film, source };
  return compiled;
});
