import type { Asset } from "../assets.ts";

// What a schema is. A schema checks an unknown value and reports what is wrong with it, with a
// path to each problem; its `is` is the type guard that check implies. Schemas only validate,
// never transform, which is what lets values be narrowed to their types without a single cast.
// Each schema also has a JSON form (assets by name), so props and kits can live in film.json:
// reading JSON back builds a value that is then checked like any other.

export interface Issue {
  /** Where the problem is: `""` for the value itself, `colors.brand`, `photos[2]`. */
  readonly path: string;
  readonly message: string;
}

export type SchemaKind =
  | "string" | "number" | "boolean" | "enum" | "color" | "at" | "markup" | "voice"
  | "font" | "image" | "video" | "audio"
  | "list" | "object" | "kit" | "optional" | "none";

/** A JSON value. */
export type Json = string | number | boolean | null | ReadonlyArray<Json> | { readonly [key: string]: Json };

/** A JSON Schema (draft 2020-12), as plain JSON. */
export type JsonSchema = { readonly [key: string]: Json };

/** Finds an asset by kind and name, for reading JSON back; null when there is none. */
export type AssetLookup = (kind: Asset["kind"], name: string) => Asset | null;

/** Writing or reading JSON: the result, or every problem with its path. */
export type JsonResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly issues: ReadonlyArray<Issue> };

export interface Schema<T> {
  readonly kind: SchemaKind;
  /** What it accepts, in words: "a list of images". */
  readonly description: string;
  /** Problems with `value`; none means it is a T. */
  check(value: unknown, path?: string): ReadonlyArray<Issue>;
  /** Whether `check` finds nothing, as a type guard. */
  is(value: unknown): value is T;
  /** JSON Schema for the JSON form: what a form or an agent writes into film.json. */
  readonly jsonSchema: JsonSchema;
  /** The value as JSON (assets by name). Values it doesn't accept, and kinds with no JSON form
   *  (markup, narration, cues), are issues. `toJson` is the friendlier call. */
  encodeJson(value: unknown, path: string): JsonResult<Json>;
  /** JSON back to a value, assets looked up by name. The value isn't checked yet: `fromJson`
   *  checks it, which is what types it. */
  decodeJson(json: unknown, assets: AssetLookup, path: string): JsonResult<unknown>;
  /** Never set: carries T for type inference (`Infer`). */
  readonly type?: T;
}

/** A field that may be left out. */
export interface OptionalSchema<T> extends Schema<T | undefined> {
  readonly kind: "optional";
  readonly inner: Schema<T>;
}

export interface EnumSchema<V extends string> extends Schema<V> {
  readonly kind: "enum";
  readonly values: ReadonlyArray<V>;
}

export interface ListSchema<T> extends Schema<ReadonlyArray<T>> {
  readonly kind: "list";
  readonly item: Schema<T>;
}

/** The fields of an object schema. */
export type Fields = { readonly [key: string]: Schema<unknown> };

export interface ObjectSchema<F extends Fields> extends Schema<Shape<F>> {
  readonly kind: "object" | "kit";
  readonly fields: F;
}

/** A kit: what every scene of a film shares. `of` type-checks a kit value where it is written. */
export interface KitSchema<F extends Fields> extends ObjectSchema<F> {
  readonly kind: "kit";
  of(value: Shape<F>): Shape<F>;
}

/** The type a schema accepts. */
export type Infer<S> = S extends Schema<infer T> ? T : never;

type OptionalKeys<F extends Fields> = { [K in keyof F]: F[K] extends { readonly kind: "optional" } ? K : never }[keyof F];
type RequiredKeys<F extends Fields> = Exclude<keyof F, OptionalKeys<F>>;
type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** The object type described by some fields: optional fields become optional keys. */
export type Shape<F extends Fields> = Simplify<
  { readonly [K in RequiredKeys<F>]: Infer<F[K]> } & { readonly [K in OptionalKeys<F>]?: Infer<F[K]> }
>;

export class SchemaError extends Error {
  override readonly name = "SchemaError";
  constructor(readonly subject: string, readonly issues: ReadonlyArray<Issue>) {
    super(`${subject}: ${issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join("; ")}`);
  }
}

/** The value as a T, or a SchemaError naming every problem. */
export function parse<T>(schema: Schema<T>, value: unknown, subject = "value"): T {
  if (schema.is(value)) return value;
  throw new SchemaError(subject, schema.check(value));
}

/** `value` as JSON, written by `schema`. Throws a SchemaError naming every problem. */
export function toJson(schema: Schema<unknown>, value: unknown, subject = "value"): Json {
  const written = schema.encodeJson(value, "");
  if (!written.ok) throw new SchemaError(subject, written.issues);
  return written.value;
}

/** JSON that `toJson` wrote, read back by `schema` (assets found with `assets`) and checked. Throws
 *  a SchemaError naming every problem. */
export function fromJson<T>(schema: Schema<T>, json: unknown, assets: AssetLookup, subject = "value"): T {
  const read = schema.decodeJson(json, assets, "");
  if (!read.ok) throw new SchemaError(subject, read.issues);
  return parse(schema, read.value, subject);
}

/** How a kind of schema is written as JSON. */
export interface JsonForm {
  readonly schema: JsonSchema;
  encode(value: unknown, path: string): JsonResult<Json>;
  decode(json: unknown, assets: AssetLookup, path: string): JsonResult<unknown>;
}

/** Builds a schema from its check and its JSON form; `is` follows from the check. */
export function schemaOf<T>(kind: SchemaKind, description: string, check: (value: unknown, path: string) => ReadonlyArray<Issue>, json: JsonForm): Schema<T> {
  return {
    kind,
    description,
    check: (value, path = "") => check(value, path),
    is: (value): value is T => check(value, "").length === 0,
    jsonSchema: json.schema,
    encodeJson: (value, path) => json.encode(value, path),
    decodeJson: (value, assets, path) => json.decode(value, assets, path),
  };
}

export const written = <T>(value: T): JsonResult<T> => ({ ok: true, value });
export const problems = (issues: ReadonlyArray<Issue>): JsonResult<never> => ({ ok: false, issues });

export const issue = (path: string, message: string): ReadonlyArray<Issue> => [{ path, message }];

/** A short description of what a value is, for messages: `a number (3)`, `an object`. */
export function describeValue(v: unknown): string {
  if (v === null) return "null";
  if (v === undefined) return "nothing";
  if (Array.isArray(v)) return `a list of ${v.length}`;
  if (typeof v === "string") return `the text ${JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}…` : v)}`;
  if (typeof v === "number" || typeof v === "boolean") return `${typeof v} ${String(v)}`;
  if (typeof v === "function") return "a function";
  return "an object";
}
