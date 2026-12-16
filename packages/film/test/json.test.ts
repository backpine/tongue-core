import { describe, expect, test } from "bun:test";
import { audio, font, fromJson, image, SchemaError, t, toJson, video, voiceover, type Asset, type AssetLookup, type Json } from "@tongue-core/film";

// The JSON form of `t` schemas: what props and kits look like in film.json, read back to the same
// values, with every problem named by its path.

const inter = font("fonts/Inter.woff2");
const hero = image("photos/hero.jpg", { maxSize: 1200 });
const broll = video("media/broll.mp4", { name: "json-broll" });
const lookupOf = (assets: ReadonlyArray<Asset>): AssetLookup => (kind, name) => assets.find((a) => a.kind === kind && a.name === name) ?? null;
const assets = lookupOf([inter, hero, broll]);
const thrown = (run: () => unknown): string => {
  try {
    run();
  } catch (e) {
    if (e instanceof SchemaError) return e.message;
    throw e;
  }
  throw new Error("expected a SchemaError");
};

describe("toJson / fromJson", () => {
  const kit = t.kit({
    colors: t.object({ ink: t.color(), accent: t.color() }),
    fonts: t.object({ display: t.font() }),
    photos: t.list(t.image(), { minLength: 1 }),
    tone: t.oneOf(["calm", "loud"]),
    tagline: t.optional(t.string({ maxLength: 40 })),
    size: t.number({ min: 0, integer: true }),
    dark: t.boolean(),
    at: t.at(),
  });
  const value = kit.of({ colors: { ink: "#101010", accent: "#ff6b3d" }, fonts: { display: inter }, photos: [hero], tone: "calm", size: 12, dark: false, at: 30 });
  /** The kit's JSON with one field replaced. */
  const withField = (key: string, json: Json): Json => {
    const written = toJson(kit, value);
    return typeof written === "object" && written !== null && !Array.isArray(written) ? { ...written, [key]: json } : written;
  };

  test("assets are written by name, everything else as it is, optional fields left out", () => {
    expect(toJson(kit, value)).toEqual({ colors: { ink: "#101010", accent: "#ff6b3d" }, fonts: { display: "inter" }, photos: ["hero"], tone: "calm", size: 12, dark: false, at: 30 });
  });

  test("fields are written in the schema's order, whatever order the value has", () => {
    const json = toJson(t.object({ b: t.number(), a: t.number() }), { a: 1, b: 2 });
    expect(JSON.stringify(json)).toBe('{"b":2,"a":1}');
  });

  test("reading back gives the same value, with the very assets the lookup found", () => {
    const back = fromJson(kit, toJson(kit, value), assets);
    expect(back).toEqual(value);
    expect(back.fonts.display).toBe(inter);
    expect(back.photos[0]).toBe(hero);
  });

  test("writing checks the value first", () => {
    expect(thrown(() => toJson(kit, { ...value, size: -1 }, "The kit"))).toBe("The kit: size: must be at least 0, got -1");
  });

  test("reading names what is wrong: unknown assets, wrong shapes, missing and extra fields", () => {
    expect(thrown(() => fromJson(kit, withField("photos", ["nope"]), assets))).toBe('value: photos[0]: there is no image named "nope"');
    expect(thrown(() => fromJson(kit, withField("fonts", { display: 3 }), assets))).toBe("value: fonts.display: expected the name of a font, got number 3");
    expect(thrown(() => fromJson(t.object({ x: t.number() }), { y: 1 }, assets))).toBe("value: y: is not one of the fields (x); x: is missing (expected a number)");
    expect(thrown(() => fromJson(t.list(t.string()), "a", assets))).toBe("value: expected a list, got the text \"a\"");
  });

  test("a font named like an image is not the image", () => {
    expect(thrown(() => fromJson(t.image(), "inter", assets))).toBe('value: there is no image named "inter"');
  });

  test("narration is written as its words and read back as cues; a cue as a moment is its frame", () => {
    const vo = voiceover({ audio: audio("v.wav"), transcript: { words: [{ text: "Hello", start: 0, end: 0.5 }, { text: "world", start: 0.6, end: 1.0 }] }, fps: 30 });
    const props = t.object({ voice: t.voice(), from: t.at() });
    const json = toJson(props, { voice: vo, from: vo("world") });
    expect(json).toEqual({ voice: { fps: 30, frames: 30, words: [{ text: "Hello", start: 0, end: 15 }, { text: "world", start: 18, end: 30 }] }, from: 18 });
    const back = fromJson(props, json, assets);
    expect(back.voice("world").start).toBe(18);
    expect(back.voice.words.map((w) => w.text)).toEqual(["Hello", "world"]);
    expect(back.from).toBe(18);
    expect(thrown(() => fromJson(t.voice(), { fps: 30, frames: 1, words: "no" }, assets))).toBe("value: Narration needs a words array.");
    expect(thrown(() => toJson(t.voice(), "hi"))).toBe('value: expected narration from voiceover() or .segment(), got the text "hi"');
  });

  test("markup has no JSON form", () => {
    expect(thrown(() => toJson(t.object({ slot: t.markup() }), { slot: "hi" }))).toBe("value: slot: markup can't be written as JSON");
    // An optional slot that isn't set is fine: it is left out.
    expect(toJson(t.object({ slot: t.optional(t.markup()), n: t.number() }), { n: 1 })).toEqual({ n: 1 });
  });
});

describe("jsonSchema", () => {
  test("describes the JSON form, for forms and agents", () => {
    const props = t.object({
      headline: t.string({ maxLength: 60 }),
      photo: t.image(),
      count: t.number({ min: 1, max: 5, integer: true }),
      tone: t.oneOf(["calm", "loud"]),
      tags: t.optional(t.list(t.string(), { maxLength: 3 })),
      accent: t.color(),
      slot: t.optional(t.markup()),
      voice: t.optional(t.voice()),
    });
    expect(props.jsonSchema).toEqual({
      type: "object",
      properties: {
        headline: { type: "string", maxLength: 60 },
        photo: { type: "string", description: "the name of an image asset", "x-tongue-asset": "image" },
        count: { type: "integer", minimum: 1, maximum: 5 },
        tone: { type: "string", enum: ["calm", "loud"] },
        tags: { type: "array", items: { type: "string" }, maxItems: 3 },
        accent: { type: "string", format: "color", description: "a color: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(), black, white or transparent" },
        slot: { not: {}, description: "markup (not available as JSON)" },
        voice: {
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
      },
      required: ["headline", "photo", "count", "tone", "accent"],
      additionalProperties: false,
    });
  });

  test("an object with no required fields has no required list", () => {
    expect(t.object({ a: t.optional(t.number()) }).jsonSchema).toEqual({ type: "object", properties: { a: { type: "number" } }, additionalProperties: false });
  });
});
