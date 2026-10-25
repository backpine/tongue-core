import { Schema } from "effect";
import type { Problem } from "../errors.ts";

// The shape of a film project, and what each of its files is for. The build only reads code and
// data (.ts, .tsx, .json); everything else in the folder is assets or notes.
//
//   tongue.json   the project file          scenes/<id>.tsx   one scene each
//   film.tsx      the timeline              kit/, lib/        shared code and JSON data
//   assets.ts     asset declarations        assets/           asset files (and JSON data)

/** A project's code and data: path (relative, "/"-separated) → text. */
export type ProjectFiles = ReadonlyMap<string, string>;

export const PROJECT_FILE = "tongue.json";
export const FILM_FILE = "film.tsx";
export const ASSETS_FILE = "assets.ts";

/** Folders the build never reads: what Tongue and other tools write. */
export const IGNORED_DIRS: ReadonlySet<string> = new Set([".tongue", "dist", "out", "node_modules", ".git"]);
/** Root files that belong to tools, not the film. */
const TOOL_FILES: ReadonlySet<string> = new Set(["tsconfig.json", "package.json"]);

const SCENE_ID = /^[a-z][a-z0-9-]*$/;
const SOURCE = /\.(ts|tsx|json)$/;

/** tongue.json: what a project is called, and the Tongue it was made with. */
export const ProjectManifest = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1, { message: "a name (not empty)" })),
  /** The Tongue version the project was made with. */
  tongue: Schema.String,
  /** The template it started from. */
  template: Schema.optionalKey(Schema.String),
});
export type ProjectManifest = typeof ProjectManifest.Type;

/** What a file is to the build. */
export type FileRole =
  | { readonly kind: "project" }
  | { readonly kind: "film" }
  | { readonly kind: "scene"; readonly id: string }
  | { readonly kind: "module" }
  | { readonly kind: "ignored" };

const dirOf = (path: string) => path.split("/").slice(0, -1).join("/");
const baseOf = (path: string) => path.split("/").pop() ?? path;

/** A clean relative path ("scenes/hook.tsx"), or null when it leaves the project or has odd characters. */
export function normalizePath(path: string): string | null {
  const parts: Array<string> = [];
  for (const part of path.replace(/\\/g, "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    if (!/^[A-Za-z0-9_@.+-]+$/.test(part)) return null;
    parts.push(part);
  }
  return parts.length === 0 ? null : parts.join("/");
}

/** What `path` is for, or the problem with it being there. */
export function roleOf(path: string): FileRole | Problem {
  const top = path.split("/")[0] ?? "";
  const depth = path.split("/").length;
  const name = baseOf(path);
  // What tools keep: their output folders, and anything hidden (.vscode/, .eslintrc.json).
  const hidden = path.split("/").some((part) => part.startsWith("."));
  if (!SOURCE.test(name) || hidden || (depth > 1 && IGNORED_DIRS.has(top))) return { kind: "ignored" };
  if (depth === 1) {
    if (path === PROJECT_FILE) return { kind: "project" };
    if (path === FILM_FILE) return { kind: "film" };
    if (path === ASSETS_FILE) return { kind: "module" };
    if (TOOL_FILES.has(path)) return { kind: "ignored" };
    return { file: path, message: `Code and data go in film.tsx, assets.ts, scenes/, kit/ or lib/; move ${path} into lib/ (or kit/, for components).` };
  }
  switch (top) {
    case "scenes": {
      if (depth > 2) return { file: path, message: `scenes/ holds one file per scene, with no folders inside; put shared code in kit/ or lib/.` };
      if (!name.endsWith(".tsx")) return { file: path, message: `scenes/ holds only scenes (.tsx files); move ${name} into lib/.` };
      const id = name.slice(0, -".tsx".length);
      if (!SCENE_ID.test(id)) return { file: path, message: `A scene file is named by its id: lowercase letters, digits and hyphens, starting with a letter (not "${id}").` };
      return { kind: "scene", id };
    }
    case "kit":
    case "lib":
      return { kind: "module" };
    case "assets":
      return name.endsWith(".json") ? { kind: "module" } : { file: path, message: `assets/ holds files, not code; move ${path} into lib/.` };
    default:
      return { file: path, message: `Code goes in scenes/, kit/ or lib/, not ${dirOf(path)}/.` };
  }
}

export const isProblem = (r: FileRole | Problem): r is Problem => "message" in r;
