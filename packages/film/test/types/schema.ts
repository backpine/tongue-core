// Type tests for `t`: what each schema infers, and that kit values are checked where written.
import { image, t, type ImageAsset, type Infer, type Cues, type At } from "@tongue-core/film";
import { assert, expectType, type Equals } from "./expect.ts";

const brandKit = t.kit({
  colors: t.object({ brand: t.color(), ink: t.color() }),
  photos: t.list(t.image()),
  tagline: t.optional(t.string()),
  tone: t.oneOf(["calm", "loud"]),
});
type Brand = Infer<typeof brandKit>;

// Required fields are required, optional ones optional, enums are literal unions.
assert<Equals<Brand["tone"], "calm" | "loud">>();
assert<Equals<Brand["photos"], ReadonlyArray<ImageAsset>>>();
assert<Equals<Brand["tagline"], string | undefined>>();
expectType<Brand>({ colors: { brand: "#1f4d36", ink: "#000" }, photos: [], tone: "calm" });

// A kit value is checked where it is written.
brandKit.of({ colors: { brand: "#fff", ink: "#000" }, photos: [image("a.jpg")], tone: "loud" });
// @ts-expect-error: `colors` is missing.
brandKit.of({ photos: [], tone: "calm" });
// @ts-expect-error: "quiet" is not one of the tones.
brandKit.of({ colors: { brand: "#fff", ink: "#000" }, photos: [], tone: "quiet" });

// The other schemas.
assert<Equals<Infer<ReturnType<typeof t.voice>>, Cues>>();
assert<Equals<Infer<ReturnType<typeof t.at>>, At>>();
assert<Equals<Infer<ReturnType<typeof t.number>>, number>>();
const pair = t.object({ a: t.boolean(), b: t.optional(t.list(t.number())) });
expectType<Infer<typeof pair>>({ a: true });
// @ts-expect-error: `a` must be a boolean.
expectType<Infer<typeof pair>>({ a: "yes" });
