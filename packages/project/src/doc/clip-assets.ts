import type { Json } from "@tongue-core/film";
import type { AssetDoc, ClipDoc, FilmDoc } from "./film-doc.ts";

// Which assets a clip needs to draw (or play), from film.json alone: a scene clip needs what its
// scene's bundle declares, the assets its props name, and the assets the kit names if the scene
// reads the kit (props and kit read with their JSON Schemas); a media clip needs its file. A
// scene's declarations may be more than it draws at any one moment (scenes often share one
// assets.ts), so this errs on the side of loading too much, never too little. Players load in
// this order; timelines can show it.

/** An asset by kind and name, as film.json refers to it. */
export interface AssetRef {
  readonly kind: AssetDoc["kind"];
  readonly name: string;
}

const isObject = (v: Json): v is { readonly [key: string]: Json } => typeof v === "object" && v !== null && !Array.isArray(v);
const isKind = (v: Json): v is AssetDoc["kind"] => v === "font" || v === "image" || v === "video" || v === "audio";

/** The assets a JSON value names, read with the JSON Schema it was written by (`x-tongue-asset`). */
function namedAssets(schema: Json, value: Json, out: Array<AssetRef>): void {
  if (!isObject(schema)) return;
  const kind = schema["x-tongue-asset"];
  if (kind !== undefined && isKind(kind)) {
    if (typeof value === "string") out.push({ kind, name: value });
    return;
  }
  const items = schema["items"];
  if (items !== undefined && Array.isArray(value)) {
    for (const item of value) namedAssets(items, item, out);
    return;
  }
  const properties = schema["properties"];
  if (properties !== undefined && isObject(properties) && isObject(value)) {
    for (const [key, field] of Object.entries(properties)) {
      const v = value[key];
      if (v !== undefined) namedAssets(field, v, out);
    }
  }
}

const unique = (refs: ReadonlyArray<AssetRef>): ReadonlyArray<AssetRef> => {
  const seen = new Map<string, AssetRef>();
  for (const r of refs) seen.set(`${r.kind}:${r.name}`, r);
  return [...seen.values()];
};

/** What every clip of a film needs, by clip id. */
export function clipAssets(doc: FilmDoc): ReadonlyMap<string, ReadonlyArray<AssetRef>> {
  const scenes = new Map(doc.scenes.map((s) => [s.id, s]));
  const kit: Array<AssetRef> = [];
  namedAssets(doc.kitSchema, doc.kit, kit);
  const out = new Map<string, ReadonlyArray<AssetRef>>();
  for (const track of doc.tracks) {
    for (const clip of track.clips) out.set(clip.id, assetsOf(clip, scenes, kit));
  }
  return out;
}

function assetsOf(clip: ClipDoc, scenes: ReadonlyMap<string, FilmDoc["scenes"][number]>, kit: ReadonlyArray<AssetRef>): ReadonlyArray<AssetRef> {
  if (clip.kind !== "scene") return [{ kind: clip.kind, name: clip.asset }];
  const scene = scenes.get(clip.scene);
  if (!scene) return [];
  const refs: Array<AssetRef> = [...scene.assets];
  namedAssets(scene.props, clip.props, refs);
  if (scene.kit) refs.push(...kit);
  return unique(refs);
}
