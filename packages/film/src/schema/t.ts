import { isAudioAsset, isFontAsset, isImageAsset, isVideoAsset, type Asset, type AudioAsset, type FontAsset, type ImageAsset, type VideoAsset } from "../assets.ts";
import { COLOR_FORMS, isColor } from "../color.ts";
import { isChild, type Child } from "../markup/node.ts";
import { frameOf, isAt, type At } from "../time/at.ts";
import { CueError, cuesFromJson, cuesToJson, isCues, type Cues } from "../time/voiceover.ts";
import {
  describeValue, issue, problems, schemaOf, written,
  type EnumSchema, type Fields, type Issue, type Json, type JsonForm, type JsonResult, type JsonSchema, type KitSchema, type ListSchema,
  type ObjectSchema, type OptionalSchema, type Schema, type Shape,
} from "./schema.ts";

// `t`: the schemas scenes declare their props with, and apps declare their kits with. Each one
// describes a value in words, checks it with paths to every problem, and narrows it to its type.
// Each also writes its values as JSON and reads them back (film.json): plain values as they are,
// assets by name, lists and objects item by item.

const at = (path: string, key: string) => (path ? `${path}.${key}` : key);
const ok: ReadonlyArray<Issue> = [];
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The JSON form of a value that is its own JSON (text, numbers, true/false): written once it
 *  checks, read back as it is (the check after reading reports what is wrong). */
function plain<T extends Json>(schema: JsonSchema, check: (value: unknown, path: string) => ReadonlyArray<Issue>, guard: (value: unknown) => value is T): JsonForm {
  return {
    schema,
    encode: (value, path) => {
      const found = check(value, path);
      if (found.length > 0) return problems(found);
      return guard(value) ? written(value) : problems(issue(path, `can't be written as JSON (${describeValue(value)})`));
    },
    decode: (json) => written(json),
  };
}

/** The JSON form of a kind that has none: a scene can take it, but not from JSON. */
function noJson(what: string): JsonForm {
  const message = `${what} can't be written as JSON`;
  return {
    schema: { not: {}, description: `${what} (not available as JSON)` },
    encode: (_value, path) => problems(issue(path, message)),
    decode: (_json, _assets, path) => problems(issue(path, message)),
  };
}

const isString = (v: unknown): v is string => typeof v === "string";
const isNumber = (v: unknown): v is number => typeof v === "number";
const isBoolean = (v: unknown): v is boolean => typeof v === "boolean";

interface LengthBounds {
  readonly minLength?: number;
  readonly maxLength?: number;
}

function string(bounds: LengthBounds = {}): Schema<string> {
  const check = (v: unknown, path: string): ReadonlyArray<Issue> => {
    if (typeof v !== "string") return issue(path, `expected text, got ${describeValue(v)}`);
    if (bounds.minLength !== undefined && v.length < bounds.minLength) return issue(path, `must be at least ${bounds.minLength} characters`);
    if (bounds.maxLength !== undefined && v.length > bounds.maxLength) return issue(path, `must be at most ${bounds.maxLength} characters`);
    return ok;
  };
  const schema: JsonSchema = {
    type: "string",
    ...(bounds.minLength !== undefined ? { minLength: bounds.minLength } : {}),
    ...(bounds.maxLength !== undefined ? { maxLength: bounds.maxLength } : {}),
  };
  return schemaOf("string", "text", check, plain(schema, check, isString));
}

interface NumberBounds {
  readonly min?: number;
  readonly max?: number;
  readonly integer?: boolean;
}

function number(bounds: NumberBounds = {}): Schema<number> {
  const range = bounds.min !== undefined && bounds.max !== undefined ? ` from ${bounds.min} to ${bounds.max}` : bounds.min !== undefined ? ` of at least ${bounds.min}` : bounds.max !== undefined ? ` of at most ${bounds.max}` : "";
  const check = (v: unknown, path: string): ReadonlyArray<Issue> => {
    if (typeof v !== "number" || !Number.isFinite(v)) return issue(path, `expected a number, got ${describeValue(v)}`);
    if (bounds.integer && !Number.isInteger(v)) return issue(path, `expected a whole number, got ${v}`);
    if (bounds.min !== undefined && v < bounds.min) return issue(path, `must be at least ${bounds.min}, got ${v}`);
    if (bounds.max !== undefined && v > bounds.max) return issue(path, `must be at most ${bounds.max}, got ${v}`);
    return ok;
  };
  const schema: JsonSchema = {
    type: bounds.integer ? "integer" : "number",
    ...(bounds.min !== undefined ? { minimum: bounds.min } : {}),
    ...(bounds.max !== undefined ? { maximum: bounds.max } : {}),
  };
  return schemaOf("number", `${bounds.integer ? "a whole number" : "a number"}${range}`, check, plain(schema, check, isNumber));
}

function boolean(): Schema<boolean> {
  const check = (v: unknown, path: string) => (typeof v === "boolean" ? ok : issue(path, `expected true or false, got ${describeValue(v)}`));
  return schemaOf("boolean", "true or false", check, plain({ type: "boolean" }, check, isBoolean));
}

/** One of a fixed set of strings: `t.oneOf(["left", "right"])`. */
function oneOf<const V extends ReadonlyArray<string>>(values: V): EnumSchema<V[number]> {
  const list = values.map((v) => JSON.stringify(v)).join(", ");
  const check = (v: unknown, path: string) => (typeof v === "string" && values.includes(v) ? ok : issue(path, `expected one of ${list}, got ${describeValue(v)}`));
  const base = schemaOf<V[number]>("enum", `one of ${list}`, check, plain({ type: "string", enum: [...values] }, check, isString));
  return { ...base, kind: "enum", values };
}

function color(): Schema<string> {
  const check = (v: unknown, path: string) => (typeof v === "string" && isColor(v) ? ok : issue(path, `expected a color (${COLOR_FORMS}), got ${describeValue(v)}`));
  return schemaOf("color", "a color", check, plain({ type: "string", format: "color", description: `a color: ${COLOR_FORMS}` }, check, isString));
}

/** A moment: in JSON, a frame number (a cue is written as the frame it starts on). */
function moment(): Schema<At> {
  const check = (v: unknown, path: string) => (isAt(v) ? ok : issue(path, `expected a frame number or a cue, got ${describeValue(v)}`));
  return schemaOf("at", "a moment (a frame number or a cue)", check, {
    schema: { type: "number", description: "a frame number" },
    encode: (value, path) => (isAt(value) ? written(frameOf(value)) : problems(check(value, path))),
    decode: (json) => written(json),
  });
}

/** Markup passed in to be placed in the scene (a slot). */
function markup(): Schema<Child> {
  return schemaOf("markup", "markup", (v, path) => (isChild(v) ? ok : issue(path, `expected markup (JSX, text or a list of them), got ${describeValue(v)}`)), noJson("markup"));
}

/** Narration: a voiceover, or a segment of one (`vo.segment(…)`). In JSON, its words (`CuesJson`), marked `x-tongue-voice`. */
function voice(): Schema<Cues> {
  const check = (v: unknown, path: string) => (isCues(v) ? ok : issue(path, `expected narration from voiceover() or .segment(), got ${describeValue(v)}`));
  return schemaOf("voice", "narration (a voiceover or a segment of one)", check, {
    schema: {
      type: "object",
      description: "narration: its words in frames from its start, the fps those are in, and its length in frames",
      "x-tongue-voice": true,
      properties: {
        fps: { type: "number", exclusiveMinimum: 0 },
        frames: { type: "number", minimum: 0 },
        words: { type: "array", items: { type: "object", properties: { text: { type: "string" }, start: { type: "number", minimum: 0 }, end: { type: "number", minimum: 0 } }, required: ["text", "start", "end"], additionalProperties: false } },
      },
      required: ["fps", "frames", "words"],
      additionalProperties: false,
    },
    encode: (value, path) => (isCues(value) ? written(cuesToJson(value)) : problems(check(value, path))),
    decode: (json, _assets, path) => {
      try {
        return written(cuesFromJson(json));
      } catch (e) {
        if (e instanceof CueError) return problems(issue(path, e.message));
        throw e;
      }
    },
  });
}

/** An asset: in JSON, its name, looked up among the film's assets when read back. */
function asset<T extends Asset>(kind: T["kind"], guard: (v: unknown) => v is T): Schema<T> {
  const a = kind === "image" || kind === "audio" ? "an" : "a";
  const check = (v: unknown, path: string) => (guard(v) ? ok : issue(path, `expected ${a} ${kind} declared with ${kind}(…), got ${describeValue(v)}`));
  return schemaOf(kind, `${a} ${kind} (from ${kind}())`, check, {
    schema: { type: "string", description: `the name of ${a} ${kind} asset`, "x-tongue-asset": kind },
    encode: (value, path) => (guard(value) ? written(value.name) : problems(check(value, path))),
    decode: (json, assets, path) => {
      if (typeof json !== "string") return problems(issue(path, `expected the name of ${a} ${kind}, got ${describeValue(json)}`));
      const found = assets(kind, json);
      return found ? written(found) : problems(issue(path, `there is no ${kind} named "${json}"`));
    },
  });
}

const font = (): Schema<FontAsset> => asset("font", isFontAsset);
const image = (): Schema<ImageAsset> => asset("image", isImageAsset);
const video = (): Schema<VideoAsset> => asset("video", isVideoAsset);
const audio = (): Schema<AudioAsset> => asset("audio", isAudioAsset);

/** Runs `step` on each item, keeping every problem. */
function eachOf<T>(items: ReadonlyArray<unknown>, step: (item: unknown, index: number) => JsonResult<T>): JsonResult<ReadonlyArray<T>> {
  const out: Array<T> = [];
  const found: Array<Issue> = [];
  items.forEach((item, i) => {
    const r = step(item, i);
    if (r.ok) out.push(r.value);
    else found.push(...r.issues);
  });
  return found.length > 0 ? problems(found) : written(out);
}

function list<T>(item: Schema<T>, bounds: LengthBounds = {}): ListSchema<T> {
  const check = (v: unknown, path: string): ReadonlyArray<Issue> => {
    if (!Array.isArray(v)) return issue(path, `expected a list, got ${describeValue(v)}`);
    if (bounds.minLength !== undefined && v.length < bounds.minLength) return issue(path, `needs at least ${bounds.minLength} items, got ${v.length}`);
    if (bounds.maxLength !== undefined && v.length > bounds.maxLength) return issue(path, `takes at most ${bounds.maxLength} items, got ${v.length}`);
    const items: ReadonlyArray<unknown> = v;
    return items.flatMap((x, i) => item.check(x, `${path}[${i}]`));
  };
  const base = schemaOf<ReadonlyArray<T>>("list", `a list of ${item.description}`, check, {
    schema: {
      type: "array",
      items: item.jsonSchema,
      ...(bounds.minLength !== undefined ? { minItems: bounds.minLength } : {}),
      ...(bounds.maxLength !== undefined ? { maxItems: bounds.maxLength } : {}),
    },
    encode: (value, path) => {
      const found = check(value, path);
      if (found.length > 0 || !Array.isArray(value)) return problems(found);
      const items: ReadonlyArray<unknown> = value;
      return eachOf(items, (x, i) => item.encodeJson(x, `${path}[${i}]`));
    },
    decode: (json, assets, path) => {
      if (!Array.isArray(json)) return problems(issue(path, `expected a list, got ${describeValue(json)}`));
      const items: ReadonlyArray<unknown> = json;
      return eachOf(items, (x, i) => item.decodeJson(x, assets, `${path}[${i}]`));
    },
  });
  return { ...base, kind: "list", item };
}

/** A field that may be left out (the scene supplies the default with `??`). In JSON, left out. */
function optional<T>(inner: Schema<T>): OptionalSchema<T> {
  const base = schemaOf<T | undefined>("optional", `${inner.description} (optional)`, (v, path) => (v === undefined ? ok : inner.check(v, path)), {
    schema: inner.jsonSchema,
    encode: (value, path) => (value === undefined ? problems(issue(path, "nothing to write: an optional value is left out")) : inner.encodeJson(value, path)),
    decode: (json, assets, path) => inner.decodeJson(json, assets, path),
  });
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

/** Objects in JSON: the fields in the schema's order, optional ones left out when unset. */
function fieldsJson(noun: string, fields: Fields): JsonForm {
  const entries = Object.entries(fields);
  const required = entries.filter(([, field]) => field.kind !== "optional").map(([key]) => key);
  return {
    schema: {
      type: "object",
      properties: Object.fromEntries(entries.map(([key, field]) => [key, field.jsonSchema])),
      ...(required.length > 0 ? { required } : {}),
      additionalProperties: false,
    },
    encode: (value, path) => {
      const found = checkFields(noun, fields, value, path);
      if (found.length > 0 || !isRecord(value)) return problems(found);
      const out: { [key: string]: Json } = {};
      const issues: Array<Issue> = [];
      for (const [key, field] of entries) {
        const v = value[key];
        if (v === undefined && field.kind === "optional") continue;
        const r = field.encodeJson(v, at(path, key));
        if (r.ok) out[key] = r.value;
        else issues.push(...r.issues);
      }
      return issues.length > 0 ? problems(issues) : written(out);
    },
    decode: (json, assets, path) => {
      if (!isRecord(json)) return problems(issue(path, `expected ${noun}, got ${describeValue(json)}`));
      const out: { [key: string]: unknown } = {};
      const issues: Array<Issue> = [];
      for (const [key, raw] of Object.entries(json)) {
        const field = fields[key];
        // Keys the schema doesn't know stay, so the check that follows names them.
        if (!field) { out[key] = raw; continue; }
        const r = field.decodeJson(raw, assets, at(path, key));
        if (r.ok) out[key] = r.value;
        else issues.push(...r.issues);
      }
      return issues.length > 0 ? problems(issues) : written(out);
    },
  };
}

function object<F extends Fields>(fields: F): ObjectSchema<F> {
  const base = schemaOf<Shape<F>>("object", `an object with ${Object.keys(fields).join(", ") || "no fields"}`, (v, path) => checkFields("an object", fields, v, path), fieldsJson("an object", fields));
  return { ...base, kind: "object", fields };
}

/** A kit: the shape of what every scene of a film shares. Apps define their own. */
function kit<F extends Fields>(fields: F): KitSchema<F> {
  const base = schemaOf<Shape<F>>("kit", `a kit with ${Object.keys(fields).join(", ")}`, (v, path) => checkFields("a kit", fields, v, path), fieldsJson("a kit", fields));
  return { ...base, kind: "kit", fields, of: (value) => value };
}

/** No value: what a scene without a kit receives. In JSON, null. */
export const none = (): Schema<undefined> => schemaOf("none", "nothing", (v, path) => (v === undefined ? ok : issue(path, `expected nothing, got ${describeValue(v)}`)), {
  schema: { type: "null" },
  encode: (value, path) => (value === undefined ? written(null) : problems(issue(path, `expected nothing, got ${describeValue(value)}`))),
  decode: (json, _assets, path) => (json === null || json === undefined ? written(undefined) : problems(issue(path, `expected null, got ${describeValue(json)}`))),
});

export const t = { string, number, boolean, oneOf, color, at: moment, markup, voice, font, image, video, audio, list, optional, object, kit };
