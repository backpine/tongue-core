import * as Schema from "effect/Schema";

// The wire format is shared by the project database, browser and CLI.
// Frame numbers are zero-based. A null track places a pin on the film ruler.
const positive = Schema.Int.check(Schema.isGreaterThan(0));
export const textLimit = 4000;
const body = Schema.String.check(Schema.isMaxLength(textLimit), Schema.isPattern(/\S/));
const fields = {
  frame: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  track: Schema.NullOr(Schema.NonEmptyString),
  text: body,
};
const identity = { id: positive, revision: positive };
export const Annotation = Schema.Struct({
  ...identity, ...fields,
  status: Schema.Literals(["open", "addressed", "closed"]),
  response: Schema.NullOr(body),
});
export type Annotation = typeof Annotation.Type;
export const annotationList = Schema.Array(Annotation);
export const Change = Schema.Union([
  Schema.Struct({ type: Schema.Literal("create"), ...fields }),
  Schema.Struct({ type: Schema.Literal("edit"), ...identity, ...fields }),
  Schema.Struct({ type: Schema.Literal("delete"), ...identity }),
]);
export type Change = typeof Change.Type;
