// What a schema is. A schema checks an unknown value and reports what is wrong with it, with a
// path to each problem; its `is` is the type guard that check implies. Schemas only validate,
// never transform, which is what lets values be narrowed to their types without a single cast.

export interface Issue {
  /** Where the problem is: `""` for the value itself, `colors.brand`, `photos[2]`. */
  readonly path: string;
  readonly message: string;
}

export type SchemaKind =
  | "string" | "number" | "boolean" | "enum" | "color" | "at" | "markup" | "voice"
  | "font" | "image" | "video" | "audio"
  | "list" | "object" | "kit" | "optional" | "none";

export interface Schema<T> {
  readonly kind: SchemaKind;
  /** What it accepts, in words: "a list of images". */
  readonly description: string;
  /** Problems with `value`; none means it is a T. */
  check(value: unknown, path?: string): ReadonlyArray<Issue>;
  /** Whether `check` finds nothing, as a type guard. */
  is(value: unknown): value is T;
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

/** Builds a schema from its check; `is` follows from it. */
export function schemaOf<T>(kind: SchemaKind, description: string, check: (value: unknown, path: string) => ReadonlyArray<Issue>): Schema<T> {
  return {
    kind,
    description,
    check: (value, path = "") => check(value, path),
    is: (value): value is T => check(value, "").length === 0,
  };
}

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
