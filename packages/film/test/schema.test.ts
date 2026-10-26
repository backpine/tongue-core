import { describe, expect, test } from "bun:test";
import { font, image, parse, SchemaError, t, voiceover, audio } from "@tongue-core/film";

const messages = (issues: ReadonlyArray<{ readonly path: string; readonly message: string }>) => issues.map((i) => `${i.path}: ${i.message}`);

describe("t", () => {
  test("primitives accept their type and describe what they reject", () => {
    expect(t.string().is("hi")).toBe(true);
    expect(messages(t.string().check(3))).toEqual([": expected text, got number 3"]);
    expect(t.string({ maxLength: 3 }).check("long", "title")[0]?.message).toBe("must be at most 3 characters");
    expect(t.number({ min: 0, max: 1 }).check(2)[0]?.message).toBe("must be at most 1, got 2");
    expect(t.number({ integer: true }).is(1.5)).toBe(false);
    expect(t.number().is(Number.NaN)).toBe(false);
    expect(t.boolean().is(false)).toBe(true);
  });

  test("oneOf narrows to its values", () => {
    const tone = t.oneOf(["calm", "loud"]);
    expect(tone.values).toEqual(["calm", "loud"]);
    expect(tone.is("calm")).toBe(true);
    expect(tone.check("quiet")[0]?.message).toBe('expected one of "calm", "loud", got the text "quiet"');
  });

  test("colors use the one color reader", () => {
    for (const c of ["#fff", "#ffff", "#1f4d36", "#1f4d36cc", "rgb(10, 20, 30)", "rgba(10 20 30 / 50%)", "white", "transparent"]) expect(t.color().is(c)).toBe(true);
    for (const c of ["#ggg", "rgb(1,2)", "teal", 12]) expect(t.color().is(c)).toBe(false);
  });

  test("assets are recognized by how they were made, not their shape", () => {
    const inter = font("fonts/Inter.woff2");
    expect(t.font().is(inter)).toBe(true);
    expect(t.font().is({ kind: "font", name: "inter", source: "x" })).toBe(false);
    expect(t.image().is(inter)).toBe(false);
  });

  test("lists and objects report every problem with its path", () => {
    const kit = t.kit({
      colors: t.object({ brand: t.color(), ink: t.color() }),
      photos: t.list(t.image(), { minLength: 1 }),
      tagline: t.optional(t.string()),
    });
    const issues = messages(kit.check({ colors: { brand: "nope" }, photos: [image("a.jpg"), "b.jpg"], extra: 1 }));
    expect(issues).toEqual([
      "extra: is not one of the fields (colors, photos, tagline)",
      "colors.brand: expected a color (#rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(), black, white or transparent), got the text \"nope\"",
      "colors.ink: is missing (expected a color)",
      "photos[1]: expected an image declared with image(…), got the text \"b.jpg\"",
    ]);
    expect(kit.is({ colors: { brand: "#fff", ink: "#000" }, photos: [image("a.jpg")] })).toBe(true);
    expect(kit.check({ colors: { brand: "#fff", ink: "#000" }, photos: [] })[0]?.message).toBe("needs at least 1 items, got 0");
  });

  test("voice accepts a voiceover or a segment of one", () => {
    const vo = voiceover({ audio: audio("v.wav"), transcript: { words: [{ text: "Hello", start: 0, end: 0.5 }, { text: "there", start: 0.5, end: 1 }] }, fps: 30 });
    expect(t.voice().is(vo)).toBe(true);
    expect(t.voice().is(vo.segment("there"))).toBe(true);
    expect(t.voice().is(() => 1)).toBe(false);
  });

  test("parse returns the value or throws a SchemaError listing everything wrong", () => {
    const point = t.object({ x: t.number(), y: t.number() });
    expect(parse(point, { x: 1, y: 2 })).toEqual({ x: 1, y: 2 });
    try {
      parse(point, { x: "1" }, "The point");
      throw new Error("expected a SchemaError");
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaError);
      expect(e instanceof Error ? e.message : "").toBe("The point: x: expected a number, got the text \"1\"; y: is missing (expected a number)");
    }
  });
});
