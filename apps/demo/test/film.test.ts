import { describe, expect, test } from "bun:test";
import { FilmError, planFilm } from "@tongue-core/film";
import film, { launchFilm } from "../src/film.tsx";
import { oakline, trattoria } from "../src/kit.ts";
import { segments, vo } from "../src/narration.ts";

// The showcase film plans, the narration lines up with its scenes, and the kit swaps.

describe("the demo film", () => {
  const plan = planFilm(film);
  const clip = (track: string, id: string) => plan.tracks.find((t) => t.id === track)?.clips.find((c) => c.id === id);

  test("plans into four tracks and 35.5 seconds", () => {
    expect(plan.tracks.map((t) => `${t.id}:${t.kind}`)).toEqual(["main:visual", "overlay:visual", "voice:audio", "sfx:audio"]);
    expect(plan.length).toBe(1065);
    expect(plan.warnings).toEqual([]);
  });

  test("each scene starts exactly when its words are spoken", () => {
    const narration = clip("voice", "narration");
    if (!narration) throw new Error("no narration clip");
    const pairs: ReadonlyArray<readonly [string, { readonly start: number }]> = [["ask", segments.ask], ["site", segments.site], ["message", segments.message]];
    for (const [id, segment] of pairs) expect(clip("main", id)?.start).toBeCloseTo(narration.start + segment.start, 6);
    expect(narration.end - narration.start).toBeCloseTo(vo.frames, 6);
  });

  test("morphs find the keys the scenes share", () => {
    const morphs = plan.tracks[0]?.transitions.filter((t) => t.style === "morph").map((t) => t.sharedKeys);
    expect(morphs).toEqual([["window", "hero-photo", "domain"], ["brand"]]);
  });

  test("the same film plans for another business, and a broken kit is refused", () => {
    expect(planFilm(launchFilm(trattoria)).length).toBe(1065);
    const broken = { ...oakline, colors: { ...oakline.colors, primary: "forest" } };
    expect(() => planFilm(launchFilm(broken))).toThrow(FilmError);
    expect(() => planFilm(launchFilm(broken))).toThrow("colors.primary: expected a color");
  });
});
