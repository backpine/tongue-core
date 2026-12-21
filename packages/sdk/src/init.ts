import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { projectFromTemplate, projectName, TemplateError, type Template, type TemplateManifest } from "@tongue-core/project";
import { builtInTemplates, readTemplateFolder } from "@tongue-core/templates";
import { Effect, FileSystem } from "effect";
import { linkFilmTypes } from "./build/build.ts";
import { InvalidRequest } from "./errors.ts";
import { sdkVersion } from "./version.ts";

// Starting a film project from a template: a built-in one by name, or a template folder by path.

/** The templates that come with Tongue. */
export const listTemplates = Effect.fn("listTemplates")(function* () {
  return yield* Effect.tryPromise({
    try: () => builtInTemplates.list(),
    catch: (e) => (e instanceof TemplateError ? e : new TemplateError({ template: "(built-in)", message: e instanceof Error ? e.message : String(e) })),
  });
});

/** A template by name (built-in) or by path (a folder with a template.json). */
export const readTemplate = Effect.fn("readTemplate")(function* (nameOrPath: string) {
  const isPath = nameOrPath.startsWith(".") || isAbsolute(nameOrPath) || nameOrPath.includes("/") || nameOrPath.includes("\\");
  return yield* Effect.tryPromise({
    try: (): Promise<Template> => (isPath ? readTemplateFolder(resolve(nameOrPath)) : builtInTemplates.read(nameOrPath)),
    catch: (e) => (e instanceof TemplateError ? e : new TemplateError({ template: nameOrPath, message: e instanceof Error ? e.message : String(e) })),
  });
});

export interface InitOptions {
  /** A built-in template's name or a template folder (default "blank"). */
  readonly template?: string;
  /** The project's name (default: from the folder's). */
  readonly name?: string;
}

export interface InitReport {
  readonly root: string;
  readonly name: string;
  readonly template: TemplateManifest;
  /** The files written, relative to the root. */
  readonly files: ReadonlyArray<string>;
}

/** Makes a new film project in `dir` (which must be empty or not exist yet) from a template. */
export const initProject = Effect.fn("initProject")(function* (dir: string, options: InitOptions = {}) {
  const fs = yield* FileSystem.FileSystem;
  const root = resolve(dir);
  if (yield* fs.exists(root)) {
    const entries = yield* fs.readDirectory(root);
    if (entries.length > 0) return yield* new InvalidRequest({ message: `${root} isn't empty; tongue init makes a project in a new or empty folder.` });
  }
  const template = yield* readTemplate(options.template ?? "blank");
  const name = options.name ?? projectName(basename(root));
  const files = projectFromTemplate(template, { name, tongue: yield* sdkVersion });
  for (const file of files) {
    const path = join(root, file.path);
    yield* fs.makeDirectory(dirname(path), { recursive: true });
    yield* fs.writeFile(path, file.bytes);
  }
  yield* linkFilmTypes(root);
  const report: InitReport = { root, name, template: template.manifest, files: files.map((f) => f.path) };
  return report;
});
