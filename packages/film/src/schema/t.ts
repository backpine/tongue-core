import { isAudioAsset, isFontAsset, isImageAsset, isVideoAsset, type AudioAsset, type FontAsset, type ImageAsset, type VideoAsset } from "../assets.ts";
import { COLOR_FORMS, isColor } from "../color.ts";
import { isChild, type Child } from "../markup/node.ts";
import { isAt, type At } from "../time/at.ts";
import { isCues, type Cues } from "../time/voiceover.ts";
import {
  describeValue, issue, schemaOf,
  type EnumSchema, type Fields, type Issue, type KitSchema, type ListSchema, type ObjectSchema, type OptionalSchema, type Schema, type Shape,
} from "./schema.ts";

// `t`: the schemas scenes declare their props with, and apps declare their kits with. Each one
// describes a value in words, checks it with paths to every problem, and narrows it to its type.

const at = (path: string, key: string) => (path ? `${path}.${key}` : key);
const ok: ReadonlyArray<Issue> = [];
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

interface LengthBounds {
  readonly minLength?: number;
  readonly maxLength?: number;
}

function string(bounds: LengthBounds = {}): Schema<string> {
  return schemaOf("string", "text", (v, path) => {
    if (typeof v !== "string") return issue(path, `expected text, got ${describeValue(v)}`);
    if (bounds.minLength !== undefined && v.length < bounds.minLength) return issue(path, `must be at least ${bounds.minLength} characters`);
    if (bounds.maxLength !== undefined && v.length > bounds.maxLength) return issue(path, `must be at most ${bounds.maxLength} characters`);
    return ok;
  });
}

interface NumberBounds {
  readonly min?: number;
  readonly max?: number;
  readonly integer?: boolean;
}

function number(bounds: NumberBounds = {}): Schema<number> {
  const range = bounds.min !== undefined && bounds.max !== undefined ? ` from ${bounds.min} to ${bounds.max}` : bounds.min !== undefined ? ` of at least ${bounds.min}` : bounds.max !== undefined ? ` of at most ${bounds.max}` : "";
  return schemaOf("number", `${bounds.integer ? "a whole number" : "a number"}${range}`, (v, path) => {
    if (typeof v !== "number" || !Number.isFinite(v)) return issue(path, `expected a number, got ${describeValue(v)}`);
    if (bounds.integer && !Number.isInteger(v)) return issue(path, `expected a whole number, got ${v}`);
    if (bounds.min !== undefined && v < bounds.min) return issue(path, `must be at least ${bounds.min}, got ${v}`);
    if (bounds.max !== undefined && v > bounds.max) return issue(path, `must be at most ${bounds.max}, got ${v}`);
    return ok;
  });
}

function boolean(): Schema<boolean> {
  return schemaOf("boolean", "true or false", (v, path) => (typeof v === "boolean" ? ok : issue(path, `expected true or false, got ${describeValue(v)}`)));
}

/** One of a fixed set of strings: `t.oneOf(["left", "right"])`. */
function oneOf<const V extends ReadonlyArray<string>>(values: V): EnumSchema<V[number]> {
  const list = values.map((v) => JSON.stringify(v)).join(", ");
  const base = schemaOf<V[number]>("enum", `one of ${list}`, (v, path) =>
    typeof v === "string" && values.includes(v) ? ok : issue(path, `expected one of ${list}, got ${describeValue(v)}`));
  return { ...base, kind: "enum", values };
}

function color(): Schema<string> {
  return schemaOf("color", "a color", (v, path) =>
    typeof v === "string" && isColor(v) ? ok : issue(path, `expected a color (${COLOR_FORMS}), got ${describeValue(v)}`));
}

function moment(): Schema<At> {
  return schemaOf("at", "a moment (a frame number or a cue)", (v, path) => (isAt(v) ? ok : issue(path, `expected a frame number or a cue, got ${describeValue(v)}`)));
}

/** Markup passed in to be placed in the scene (a slot). */
function markup(): Schema<Child> {
  return schemaOf("markup", "markup", (v, path) => (isChild(v) ? ok : issue(path, `expected markup (JSX, text or a list of them), got ${describeValue(v)}`)));
}

/** Narration: a voiceover, or a segment of one (`vo.segment(…)`). */
function voice(): Schema<Cues> {
  return schemaOf("voice", "narration (a voiceover or a segment of one)", (v, path) =>
    isCues(v) ? ok : issue(path, `expected narration from voiceover() or .segment(), got ${describeValue(v)}`));
}

const asset = <T>(kind: "font" | "image" | "video" | "audio", guard: (v: unknown) => v is T): Schema<T> =>
  schemaOf(kind, `${kind === "image" || kind === "audio" ? "an" : "a"} ${kind} (from ${kind}())`, (v, path) =>
    guard(v) ? ok : issue(path, `expected ${kind === "image" || kind === "audio" ? "an" : "a"} ${kind} declared with ${kind}(…), got ${describeValue(v)}`));

const font = (): Schema<FontAsset> => asset("font", isFontAsset);
const image = (): Schema<ImageAsset> => asset("image", isImageAsset);
const video = (): Schema<VideoAsset> => asset("video", isVideoAsset);
const audio = (): Schema<AudioAsset> => asset("audio", isAudioAsset);

function list<T>(item: Schema<T>, bounds: LengthBounds = {}): ListSchema<T> {
  const base = schemaOf<ReadonlyArray<T>>("list", `a list of ${item.description}`, (v, path) => {
    if (!Array.isArray(v)) return issue(path, `expected a list, got ${describeValue(v)}`);
    if (bounds.minLength !== undefined && v.length < bounds.minLength) return issue(path, `needs at least ${bounds.minLength} items, got ${v.length}`);
    if (bounds.maxLength !== undefined && v.length > bounds.maxLength) return issue(path, `takes at most ${bounds.maxLength} items, got ${v.length}`);
    const items: ReadonlyArray<unknown> = v;
    return items.flatMap((x, i) => item.check(x, `${path}[${i}]`));
  });
  return { ...base, kind: "list", item };
}

/** A field that may be left out (the scene supplies the default with `??`). */
function optional<T>(inner: Schema<T>): OptionalSchema<T> {
  const base = schemaOf<T | undefined>("optional", `${inner.description} (optional)`, (v, path) => (v === undefined ? ok : inner.check(v, path)));
  return { ...base, kind: "optional", inner };
}

function checkFields(noun: string, fields: Fields, v: unknown, path: string): ReadonlyArray<Issue> {
  if (!isRecord(v)) return issue(path, `expected ${noun} with ${Object.keys(fields).join(", ") || "no fields"}, got ${describeValue(v)}`);
  const unknownKeys = Object.keys(v).filter((k) => !(k in fields));
  return [
    ...unknownKeys.map((k) => ({ path: at(path, k), message: `is not one of the fields (${Object.keys(fields).join(", ") || "none"})` })),
    ...Object.entries(fields).flatMap(([key, field]) => {
      if (!(key in v) && field.kind !== "optional") return issue(at(path, key), `is missing (expected ${field.description})`);
      return field.check(v[key], at(path, key));
    }),
  ];
}

function object<F extends Fields>(fields: F): ObjectSchema<F> {
  const base = schemaOf<Shape<F>>("object", `an object with ${Object.keys(fields).join(", ") || "no fields"}`, (v, path) => checkFields("an object", fields, v, path));
  return { ...base, kind: "object", fields };
}

/** A kit: the shape of what every scene of a film shares. Apps define their own. */
function kit<F extends Fields>(fields: F): KitSchema<F> {
  const base = schemaOf<Shape<F>>("kit", `a kit with ${Object.keys(fields).join(", ")}`, (v, path) => checkFields("a kit", fields, v, path));
  return { ...base, kind: "kit", fields, of: (value) => value };
}

/** No value: what a scene without a kit receives. */
export const none = (): Schema<undefined> => schemaOf("none", "nothing", (v, path) => (v === undefined ? ok : issue(path, `expected nothing, got ${describeValue(v)}`)));

export const t = { string, number, boolean, oneOf, color, at: moment, markup, voice, font, image, video, audio, list, optional, object, kit };
