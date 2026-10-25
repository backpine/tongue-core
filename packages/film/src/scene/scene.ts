import type { Child } from "../markup/node.ts";
import { SchemaError, type Fields, type Schema, type Shape } from "../schema/schema.ts";
import { none, t } from "../schema/t.ts";

// A scene: one self-contained piece of a film, written once and placed on the timeline as clips.
// It declares the props it takes and the kit it needs (both checked when a clip is planned), how
// long it runs, which morph keys it offers to transitions, and how to render a frame. Time inside
// a scene starts at 0, wherever its clip sits.
//
//   export default scene({
//     name: "pricing",
//     props: { headline: t.string(), voice: t.voice() },
//     duration: ({ voice }) => voice.frames,
//     keys: ["headline"],
//     render: ({ headline }) => <h1 morph="headline">{headline}</h1>,
//   });

export class SceneError extends Error {
  override readonly name = "SceneError";
}

/** A scene with its props and kit bound: what a clip plays. */
export interface SceneInstance {
  readonly scene: SceneDefinition;
  /** The props it was given, checked (`{}` when the clip passed none). */
  readonly props: unknown;
  /** Frames. */
  readonly duration: number;
  /** The markup for the current frame (call it while a frame is drawn: it may read `now()`). */
  render(): Child;
}

/** What the timeline and the renderer need from any scene, whatever its props and kit. */
export interface SceneDefinition {
  readonly kind: "scene";
  readonly name: string;
  /** The morph keys it offers to transitions. Empty: not declared. */
  readonly keys: ReadonlyArray<string>;
  readonly propsSchema: Schema<unknown>;
  readonly kitSchema: Schema<unknown>;
  /** Checks the props and the kit, then binds them. Throws a SchemaError naming every problem. */
  instantiate(props: unknown, kit: unknown): SceneInstance;
}

/** A scene whose props are P and whose kit is K. */
export interface Scene<P, K> extends SceneDefinition {
  readonly propsSchema: Schema<P>;
  readonly kitSchema: Schema<K>;
}

interface SceneSpecBase<F extends Fields, K> {
  /** Used in messages and timeline listings (default "scene"). */
  readonly name?: string;
  /** The props, as `t` schemas: `{ headline: t.string() }`. */
  readonly props?: F;
  /** Frames: a number, or one worked out from the props and kit. */
  readonly duration: number | ((props: Shape<F>, kit: K) => number);
  /** Morph keys the scene offers to transitions. */
  readonly keys?: ReadonlyArray<string>;
  /** The scene's markup at the current frame. Read the time with `now()`. */
  render(props: Shape<F>, kit: K): Child;
}

/** A scene that needs no kit. */
export interface SceneSpec<F extends Fields> extends SceneSpecBase<F, undefined> {
  readonly kit?: undefined;
}

/** A scene that reads a kit: the film must supply one that fits `kit`. */
export interface KitSceneSpec<F extends Fields, K> extends SceneSpecBase<F, K> {
  readonly kit: Schema<K>;
}

const made = new WeakSet<object>();
export const isScene = (v: unknown): v is SceneDefinition => typeof v === "object" && v !== null && made.has(v);

interface Build<P, K> {
  readonly name?: string;
  readonly duration: number | ((props: P, kit: K) => number);
  readonly keys?: ReadonlyArray<string>;
  render(props: P, kit: K): Child;
}

function build<P, K>(propsSchema: Schema<P>, kitSchema: Schema<K>, spec: Build<P, K>): Scene<P, K> {
  const name = spec.name ?? "scene";
  const keys = [...new Set(spec.keys ?? [])];
  const self: Scene<P, K> = {
    kind: "scene",
    name,
    keys,
    propsSchema,
    kitSchema,
    instantiate(given: unknown, kit: unknown): SceneInstance {
      // A clip that passes no props passes none: the same as `{}`.
      const props = given === undefined ? {} : given;
      if (!propsSchema.is(props)) throw new SchemaError(`The props of scene "${name}"`, propsSchema.check(props));
      // A scene that declares no kit doesn't receive the film's.
      const kitValue = kitSchema.kind === "none" ? undefined : kit;
      if (!kitSchema.is(kitValue)) throw new SchemaError(`The kit scene "${name}" needs`, kitSchema.check(kitValue));
      const duration = typeof spec.duration === "number" ? spec.duration : spec.duration(props, kitValue);
      if (!Number.isFinite(duration) || duration <= 0) throw new SceneError(`Scene "${name}" has a duration of ${duration} frames; it must be more than 0.`);
      return { scene: self, props, duration, render: () => spec.render(props, kitValue) };
    },
  };
  made.add(self);
  return self;
}

export function scene<F extends Fields = Record<never, never>>(spec: SceneSpec<F>): Scene<Shape<F>, undefined>;
export function scene<F extends Fields, K>(spec: KitSceneSpec<F, K>): Scene<Shape<F>, K>;
export function scene(spec: SceneSpec<Fields> | KitSceneSpec<Fields, unknown>): SceneDefinition {
  const props = t.object(spec.props ?? {});
  return spec.kit === undefined ? build(props, none(), spec) : build(props, spec.kit, spec);
}
