import { SchemaError, toJson, type Json, type SceneDefinition } from "@tongue-core/film";
import type { ClipPlan, EnterPreset, ExitPreset, FilmPlan, Origin, TransitionPlan } from "@tongue-core/film/model";
import { Effect, Schema } from "effect";
import { TimelineError } from "../errors.ts";
import { EaseName, type AssetDoc, type ClipDoc, type FilmDoc, type SceneDoc, type TrackDoc, type TransitionDoc } from "./film-doc.ts";

// A planned film as film.json. Planning has already checked the timeline; what is left to refuse
// is what film.json can't hold yet (inline clips, narration, eases given as functions, scenes from
// outside scenes/), each with the clip it is about and what to change.

/** A scene of the project: its entry in film.json and the scene its bundle exports. */
export interface ProjectScene {
  readonly doc: SceneDoc;
  readonly scene: SceneDefinition;
}

const isEaseName = Schema.is(EaseName);

/** Something film.json can't hold, about a clip (or the film, when null). */
class Refusal extends Error {
  constructor(readonly clip: string | null, message: string) {
    super(message);
  }
}

const originDoc = (origin: Origin | null) => (origin ? { file: origin.file, line: origin.line } : null);

function jsonOf(schema: SceneDefinition["propsSchema"], value: unknown, clip: string | null, subject: string): Json {
  try {
    return toJson(schema, value, subject);
  } catch (e) {
    if (e instanceof SchemaError) throw new Refusal(clip, e.message);
    throw e;
  }
}

function clipDoc(clip: ClipPlan, ids: ReadonlyMap<SceneDefinition, string>): ClipDoc {
  const placed = { id: clip.id, start: clip.start, duration: clip.duration, end: clip.end, origin: originDoc(clip.origin) };
  const s = clip.source;
  const blended = clip.blend === "normal" ? {} : { blend: clip.blend };
  switch (s.kind) {
    case "scene": {
      const scene = s.instance.scene;
      const id = ids.get(scene);
      if (id === undefined) throw new Refusal(clip.id, `Clip "${clip.id}" plays scene "${scene.name}", which isn't one of the project's scenes; move it to scenes/${scene.name}.tsx.`);
      return { kind: "scene", ...placed, scene: id, props: jsonOf(scene.propsSchema, s.instance.props, clip.id, `Clip "${clip.id}"'s props`), opacity: clip.opacity, ...blended };
    }
    case "video":
      return { kind: "video", ...placed, asset: s.asset.name, in: s.in, out: s.out, speed: s.speed, reverse: s.reverse, freeze: s.freeze, fit: s.fit, opacity: clip.opacity, ...blended };
    case "image":
      return { kind: "image", ...placed, asset: s.asset.name, fit: s.fit, opacity: clip.opacity, ...blended };
    case "audio": {
      const voice = s.voice === null ? {} : { voice: { words: s.voice.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) } };
      return { kind: "audio", ...placed, asset: s.asset.name, in: s.in, out: s.out, speed: s.speed, gain: s.gain, fadeIn: s.fadeIn, fadeOut: s.fadeOut, ...voice };
    }
    case "inline":
      throw new Refusal(clip.id, `Clip "${clip.id}" is inline markup, which film.json can't hold; make it a scene in scenes/.`);
  }
}

/** An ease as film.json writes it: by name. */
function easeName(ease: TransitionPlan["ease"], where: string, clip: string): typeof EaseName.Type {
  if (isEaseName(ease)) return ease;
  throw new Refusal(clip, `${where} has an ease given as a function; film.json takes a named ease (linear, glide, settle, snap, in, out, swift).`);
}

function enterDoc(p: EnterPreset, where: string, clip: string) {
  if (typeof p === "string") return p;
  return { kind: p.kind, from: p.from, ...(p.frames !== undefined ? { frames: p.frames } : {}), ...(p.ease !== undefined ? { ease: easeName(p.ease, where, clip) } : {}), ...(p.spring ? { spring: p.spring } : {}) };
}

function exitDoc(p: ExitPreset, where: string, clip: string) {
  if (typeof p === "string") return p;
  return { kind: p.kind, to: p.to, ...(p.frames !== undefined ? { frames: p.frames } : {}), ...(p.ease !== undefined ? { ease: easeName(p.ease, where, clip) } : {}) };
}

function transitionDoc(t: TransitionPlan): TransitionDoc {
  const where = `The ${t.style} transition into "${t.to}"`;
  const joining = { from: t.from, to: t.to, frames: t.frames, ease: easeName(t.ease, where, t.to), start: t.start, end: t.end, origin: originDoc(t.origin) };
  switch (t.style) {
    case "fade": return { style: "fade", ...joining };
    case "wipe": return { style: "wipe", ...joining, direction: t.direction };
    case "push": return { style: "push", ...joining, direction: t.direction };
    case "dissolve": return { style: "dissolve", ...joining, noise: t.dissolve.noise, size: t.dissolve.size, edge: t.dissolve.edge };
    case "morph":
      return { style: "morph", ...joining, others: { enter: enterDoc(t.others.enter, where, t.to), exit: exitDoc(t.others.exit, where, t.to), stagger: t.others.stagger }, sharedKeys: t.sharedKeys };
  }
}

/** The film's kit, written by the kit schema its scenes declare (all of them the same one), and
 *  that schema as JSON Schema. */
function kitDoc(kit: unknown, scenes: ReadonlyArray<ProjectScene>): { readonly kit: Json; readonly kitSchema: Json } {
  const declaring = scenes.filter((s) => s.scene.kitSchema.kind !== "none");
  const first = declaring[0];
  if (!first) return { kit: null, kitSchema: null };
  const shape = JSON.stringify(first.scene.kitSchema.jsonSchema);
  const other = declaring.find((s) => JSON.stringify(s.scene.kitSchema.jsonSchema) !== shape);
  if (other) throw new Refusal(null, `Scenes "${first.doc.id}" and "${other.doc.id}" declare different kits; film.json writes one kit, so every scene that reads it must declare the same kit.`);
  return { kit: jsonOf(first.scene.kitSchema, kit, null, "The film's kit"), kitSchema: first.scene.kitSchema.jsonSchema };
}

const assetDoc = (a: FilmPlan["assets"][number]): AssetDoc => {
  const identity = { ...(a.sha256 === undefined ? {} : { sha256: a.sha256 }), ...(a.prepared === undefined ? {} : { prepared: a.prepared }) };
  switch (a.kind) {
    case "font": return { kind: "font", name: a.name, source: a.source, ...identity, ...(a.italic ? { italic: a.italic.name } : {}) };
    case "image": return { kind: "image", name: a.name, source: a.source, maxSize: a.maxSize, ...identity };
    case "video": return { kind: "video", name: a.name, source: a.source, maxSize: a.maxSize, ...identity };
    case "audio": return { kind: "audio", name: a.name, source: a.source, ...identity };
  }
};

/** A film planned with `stableIds` as film.json. `background` is the color as the film wrote it. */
export const filmDocOf = Effect.fn("filmDocOf")(function* (plan: FilmPlan, background: string, scenes: ReadonlyArray<ProjectScene>) {
  return yield* Effect.try({
    try: (): FilmDoc => {
      const ids = new Map(scenes.map((s) => [s.scene, s.doc.id]));
      const tracks = plan.tracks.map((t): TrackDoc => ({ id: t.id, kind: t.kind, clips: t.clips.map((c) => clipDoc(c, ids)), transitions: t.transitions.map(transitionDoc) }));
      return {
        format: "tongue.film",
        version: 1,
        film: { width: plan.width, height: plan.height, fps: plan.fps, background, tail: plan.tail, length: plan.length },
        ...kitDoc(plan.kit, scenes),
        scenes: scenes.map((s) => s.doc),
        assets: plan.assets.map(assetDoc),
        tracks,
        warnings: plan.warnings,
      };
    },
    catch: (e) => (e instanceof Refusal ? new TimelineError({ clip: e.clip, message: e.message }) : new TimelineError({ clip: null, message: e instanceof Error ? e.message : String(e) })),
  });
});
