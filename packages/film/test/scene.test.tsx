import { describe, expect, test } from "bun:test";
import { image, isScene, scene, SceneError, SchemaError, t } from "@tongue-core/film";
import { isNode } from "@tongue-core/film/model";

const brand = t.kit({ ink: t.color(), hero: t.image() });

const Hero = scene({
  name: "hero",
  kit: brand,
  props: { headline: t.string(), seconds: t.optional(t.number({ min: 1 })) },
  duration: ({ seconds }) => (seconds ?? 2) * 30,
  keys: ["headline", "headline"],
  render: ({ headline }, kit) => <h1 morph="headline" style={{ color: kit.ink }}>{headline}</h1>,
});

describe("scene", () => {
  test("a scene is registered and keeps its name and de-duplicated keys", () => {
    expect(isScene(Hero)).toBe(true);
    expect(isScene({ kind: "scene" })).toBe(false);
    expect(Hero.name).toBe("hero");
    expect(Hero.keys).toEqual(["headline"]);
  });

  test("instantiate checks props and kit, then binds them", () => {
    const kit = { ink: "#111", hero: image("scene-hero.jpg") };
    const bound = Hero.instantiate({ headline: "Hi", seconds: 3 }, kit);
    expect(bound.duration).toBe(90);
    expect(bound.scene).toBe(Hero);
    const markup = bound.render();
    expect(isNode(markup) && markup.kind === "element" && markup.tag === "h1").toBe(true);
    expect(Hero.instantiate({ headline: "Hi" }, kit).duration).toBe(60);
  });

  test("bad props and a bad kit are reported by path", () => {
    expect(() => Hero.instantiate({ headline: 1 }, { ink: "#111", hero: image("scene-hero.jpg") })).toThrow(SchemaError);
    expect(() => Hero.instantiate({ headline: "Hi" }, { ink: "nope" })).toThrow(
      'The kit scene "hero" needs: ink: expected a color (#rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(), black, white or transparent), got the text "nope"; hero: is missing (expected an image (from image()))',
    );
  });

  test("scenes without props or kit accept nothing", () => {
    const Logo = scene({ duration: 10, render: () => <div /> });
    expect(Logo.name).toBe("scene");
    expect(Logo.instantiate(undefined, undefined).duration).toBe(10);
    expect(Logo.instantiate({}, undefined).duration).toBe(10);
    expect(() => Logo.instantiate({ stray: 1 }, undefined)).toThrow("stray: is not one of the fields (none)");
    // A scene without a kit ignores the film's.
    expect(Logo.instantiate(undefined, { ink: "#000" }).duration).toBe(10);
  });

  test("a duration must be more than zero", () => {
    const Empty = scene({ name: "empty", props: { n: t.number() }, duration: ({ n }) => n, render: () => null });
    expect(() => Empty.instantiate({ n: 0 }, undefined)).toThrow(SceneError);
  });
});
