import {
  audio, Clip, collectAssetsSync, Film, font, fromJson, image, narration, SchemaError, Track, Transition, video,
  type Asset, type AssetLookup, type Json, type Node, type SceneDefinition, type Schema,
} from "@tongue-core/film";
import { setOrigin } from "@tongue-core/film/model";
import { Effect } from "effect";
import { DocError } from "../errors.ts";
import type { ClipDoc, FilmDoc, Origin, TrackDoc, TransitionDoc } from "./film-doc.ts";
import { docError } from "./issues.ts";

// film.json back to a film: the same <Film>, <Track>, <Clip> and <Transition> the project's own
// film.tsx writes, with every clip placed where the document says, props and the kit read back by
// their scenes' schemas, and assets made from the document's list. Planning the result gives the
// document again.

/** The scenes a film's clips play, by id: what each scene bundle exports by default. */
export type SceneModules = ReadonlyMap<string, SceneDefinition>;

/** The film's assets, made from the document: each once per kind and name, in its order. */
export function assetsOf(doc: FilmDoc): ReadonlyArray<Asset> {
  return collectAssetsSync(() => doc.assets.map((a): Asset => {
    const identity = { ...(a.sha256 === undefined ? {} : { sha256: a.sha256 }), ...(a.prepared === undefined ? {} : { prepared: a.prepared }) };
    switch (a.kind) {
      case "font": {
        const italic = a.italic === undefined ? undefined : doc.assets.find((other) => other.kind === "font" && other.name === a.italic);
        return font(a.source, { name: a.name, ...identity, ...(italic ? { italic: italic.source } : {}) });
      }
      case "image": return image(a.source, { name: a.name, maxSize: a.maxSize, ...identity });
      case "video": return video(a.source, { name: a.name, maxSize: a.maxSize, ...identity });
      case "audio": return audio(a.source, { name: a.name, ...identity });
    }
  })).value;
}

/** Finds the document's assets by kind and name. */
export function assetLookup(assets: ReadonlyArray<Asset>): AssetLookup {
  const byKey = new Map(assets.map((a) => [`${a.kind}:${a.name}`, a]));
  return (kind, name) => byKey.get(`${kind}:${name}`) ?? null;
}

/** Reads the parts of a document that need the scenes (props, the kit), with every problem at its path. */
class Reader {
  constructor(private readonly scenes: SceneModules, private readonly lookup: AssetLookup, private readonly subject = "film.json doesn't fit its scenes") {}

  scene(id: string, path: string): SceneDefinition {
    const found = this.scenes.get(id);
    if (!found) throw docError("film.json names a scene the build doesn't have", [{ path, message: `no bundle for scene "${id}"` }]);
    return found;
  }

  read<T>(schema: Schema<T>, json: unknown, path: string): T {
    try {
      return fromJson(schema, json, this.lookup, path);
    } catch (e) {
      if (!(e instanceof SchemaError)) throw e;
      throw docError(this.subject, e.issues.map((i) => ({ path: i.path ? `${path}.${i.path}` : path, message: i.message })));
    }
  }

  asset<K extends Asset["kind"]>(kind: K, name: string, path: string): Extract<Asset, { readonly kind: K }> {
    const found = this.lookup(kind, name);
    const asset = found && isKind(found, kind) ? found : null;
    if (!asset) throw docError("film.json names an asset it doesn't list", [{ path, message: `there is no ${kind} named "${name}"` }]);
    return asset;
  }
}

/** The film's kit, read back by the kit schema its scenes declare (undefined when none does). */
function kitOf(doc: FilmDoc, reader: Reader): unknown {
  const declaring = doc.scenes.find((s) => s.kit);
  return doc.kit === null || !declaring ? undefined : reader.read(reader.scene(declaring.id, "kit").kitSchema, doc.kit, "kit");
}

const isKind = <K extends Asset["kind"]>(asset: Asset, kind: K): asset is Extract<Asset, { readonly kind: K }> => asset.kind === kind;

function clipNode(clip: ClipDoc, path: string, reader: Reader, fps: number): Node {
  const placed = { id: clip.id, from: clip.start, duration: clip.duration };
  switch (clip.kind) {
    case "scene": {
      const scene = reader.scene(clip.scene, `${path}.scene`);
      return Clip({ ...placed, scene, props: reader.read(scene.propsSchema, clip.props, `${path}.props`), opacity: clip.opacity, blend: clip.blend ?? "normal" });
    }
    case "video":
      return Clip({ ...placed, video: reader.asset("video", clip.asset, `${path}.asset`), in: clip.in, out: clip.out, speed: clip.speed, reverse: clip.reverse, freeze: clip.freeze, fit: clip.fit, opacity: clip.opacity, blend: clip.blend ?? "normal" });
    case "image":
      return Clip({ ...placed, image: reader.asset("image", clip.asset, `${path}.asset`), fit: clip.fit, opacity: clip.opacity, blend: clip.blend ?? "normal" });
    case "audio": {
      const asset = reader.asset("audio", clip.asset, `${path}.asset`);
      // Narration is the clip's words, in frames from its start: a voiceover over the file from `in`.
      if (clip.voice !== undefined) {
        const voice = narration(asset, { fps, frames: clip.duration, words: clip.voice.words }, clip.in);
        return Clip({ ...placed, voice, gain: clip.gain, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut });
      }
      return Clip({ ...placed, audio: asset, in: clip.in, out: clip.out, speed: clip.speed, gain: clip.gain, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut });
    }
  }
}

function transitionNode(t: TransitionDoc): Node {
  switch (t.style) {
    case "fade": return Transition.Fade({ frames: t.frames, ease: t.ease });
    case "wipe": return Transition.Wipe({ frames: t.frames, ease: t.ease, direction: t.direction });
    case "push": return Transition.Push({ frames: t.frames, ease: t.ease, direction: t.direction });
    case "dissolve": return Transition.Dissolve(t.edge === null ? { frames: t.frames, ease: t.ease, noise: t.noise, size: t.size } : { frames: t.frames, ease: t.ease, noise: t.noise, size: t.size, edge: t.edge });
    case "morph": return Transition.Morph({ frames: t.frames, ease: t.ease, others: t.others });
  }
}

/** `node`, remembered as written where the document says. */
function placedAt(node: Node, origin: Origin): Node {
  if (origin) setOrigin(node, origin);
  return node;
}

/** A track's clips in order, each transition just before the clip it brings in. */
function trackNode(track: TrackDoc, path: string, reader: Reader, fps: number): Node {
  const into = new Map(track.transitions.map((t) => [t.to, t]));
  const children = track.clips.flatMap((clip, i) => {
    const t = into.get(clip.id);
    const node = placedAt(clipNode(clip, `${path}.clips[${i}]`, reader, fps), clip.origin);
    return t ? [placedAt(transitionNode(t), t.origin), node] : [node];
  });
  return Track({ id: track.id, children });
}

/** The film a document describes, ready to plan (with `stableIds`). Fails with a DocError naming the
 *  path of anything the scenes reject. */
export const assembleFilm = Effect.fn("assembleFilm")(function* (doc: FilmDoc, scenes: SceneModules) {
  return yield* Effect.try({
    try: (): Node => {
      const assets = assetsOf(doc);
      const reader = new Reader(scenes, assetLookup(assets));
      return Film({
        width: doc.film.width,
        height: doc.film.height,
        fps: doc.film.fps,
        background: doc.film.background,
        kit: kitOf(doc, reader),
        tail: doc.film.tail,
        assets,
        children: doc.tracks.map((track, i) => trackNode(track, `tracks[${i}]`, reader, doc.film.fps)),
      });
    },
    catch: (e) => (e instanceof DocError ? e : docError("film.json couldn't be assembled", [{ path: "", message: e instanceof Error ? e.message : String(e) }])),
  });
});

/** A film of one scene: the scene alone from frame 0, for as long as it runs with `props` (by
 *  default, the props of the first clip that plays it, or none). Same size, kit and assets. */
export const sceneFilmDoc = Effect.fn("sceneFilmDoc")(function* (doc: FilmDoc, scenes: SceneModules, sceneId: string, props?: Json) {
  return yield* Effect.try({
    try: (): FilmDoc => {
      if (!doc.scenes.some((s) => s.id === sceneId)) {
        throw docError(`There is no scene "${sceneId}"`, [{ path: "scenes", message: doc.scenes.map((s) => s.id).join(", ") }]);
      }
      const played = doc.tracks.flatMap((t) => t.clips).find((c) => c.kind === "scene" && c.scene === sceneId);
      const given: Json = props ?? (played?.kind === "scene" ? played.props : {});
      const reader = new Reader(scenes, assetLookup(assetsOf(doc)), `Scene "${sceneId}" doesn't take these props`);
      const scene = reader.scene(sceneId, "scenes");
      const { duration } = scene.instantiate(reader.read(scene.propsSchema, given, "props"), kitOf(doc, reader));
      return {
        ...doc,
        film: { ...doc.film, tail: 0, length: Math.ceil(duration - 1e-6) },
        tracks: [{
          id: "scene",
          kind: "visual",
          clips: [{ kind: "scene", id: sceneId, scene: sceneId, props: given, start: 0, duration, end: duration, opacity: 1, origin: null }],
          transitions: [],
        }],
        warnings: [],
      };
    },
    catch: (e) => (e instanceof DocError ? e : docError(`Scene "${sceneId}" doesn't play with these props`, [{ path: "props", message: e instanceof Error ? e.message : String(e) }])),
  });
});
