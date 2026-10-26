import { planFilm, type Json, type MediaInfo } from "@tongue-core/film";
import { filmRoot } from "@tongue-core/film/model";
import { Effect } from "effect";
import { TimelineError } from "../errors.ts";
import { assembleFilm } from "../doc/assemble.ts";
import { decodeFilmDoc } from "../doc/check.ts";
import { formatFilmDoc, type FilmDoc, type SceneDoc } from "../doc/film-doc.ts";
import { filmDocOf, type ProjectScene } from "../doc/from-plan.ts";
import { docError } from "../doc/issues.ts";
import type { LoadedScene } from "../load/scene.ts";
import type { LoadedProject } from "./load-project.ts";

// A loaded project's timeline as film.json. Planned with stable ids, written as data, checked,
// and then proven: film.json, assembled with the scenes and planned again, must give film.json
// back exactly. A difference is a bug in Tongue, never the film's fault, and the build says so.

export interface ExtractOptions {
  /** Media lengths, for clips that play a file to its end (what the host's import found). */
  readonly media?: MediaInfo;
}

/** A scene's entry in film.json. */
export function sceneDoc(s: LoadedScene): SceneDoc {
  return {
    id: s.id,
    file: s.bundle.entry,
    bundle: s.bundle.path,
    hash: s.bundle.hash,
    keys: s.scene.keys,
    kit: s.scene.kitSchema.kind !== "none",
    assets: s.assets.map((a) => ({ kind: a.kind, name: a.name })),
    props: s.scene.propsSchema.jsonSchema,
  };
}

const isList = (v: Json): v is ReadonlyArray<Json> => Array.isArray(v);
const isObject = (v: Json): v is { readonly [key: string]: Json } => typeof v === "object" && v !== null && !Array.isArray(v);

/** Where two JSON values first differ, as a path (null when they are the same). */
export function firstDifference(a: Json, b: Json, path = ""): string | null {
  if (a === b) return null;
  if (isList(a) && isList(b)) {
    if (a.length !== b.length) return `${path} (${a.length} items, then ${b.length})`;
    for (let i = 0; i < a.length; i++) {
      const d = firstDifference(a[i] ?? null, b[i] ?? null, `${path}[${i}]`);
      if (d !== null) return d;
    }
    return null;
  }
  if (isObject(a) && isObject(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDifference(a[key] ?? null, b[key] ?? null, path ? `${path}.${key}` : key);
      if (d !== null) return d;
    }
    return null;
  }
  return `${path || "(the document)"}: ${JSON.stringify(a)} became ${JSON.stringify(b)}`;
}

const planned = (run: () => ReturnType<typeof planFilm>) =>
  Effect.try({ try: run, catch: (e) => new TimelineError({ clip: null, message: e instanceof Error ? e.message : String(e) }) });

export const extractFilm = Effect.fn("extractFilm")(function* (project: LoadedProject, options: ExtractOptions = {}) {
  const media = options.media;
  const plan = yield* planned(() => planFilm(project.film, { stableIds: true, assets: project.declared, ...(media ? { media } : {}) }));
  const scenes: ReadonlyArray<ProjectScene> = project.scenes.map((s) => ({ doc: sceneDoc(s), scene: s.scene }));
  const written = yield* filmDocOf(plan, filmRoot(project.film).background, scenes);
  const doc = yield* decodeFilmDoc(written);

  // The proof: film.json, back through its scenes, is the same film.json.
  const modules = new Map(project.scenes.map((s) => [s.id, s.scene]));
  const assembled = yield* assembleFilm(doc, modules);
  const again = yield* planned(() => planFilm(assembled, { stableIds: true, ...(media ? { media } : {}) }));
  const rewritten = yield* filmDocOf(again, filmRoot(assembled).background, scenes);
  if (formatFilmDoc(rewritten) !== formatFilmDoc(doc)) {
    const where = firstDifference(doc, rewritten) ?? "somewhere";
    return yield* docError("film.json doesn't reproduce the film exactly (a bug in Tongue; please report it)", [{ path: "", message: where }]);
  }
  const out: FilmDoc = doc;
  return out;
});
