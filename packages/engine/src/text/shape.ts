import type { ResolvedFont } from "./fonts.ts";

// Shaping for Latin text: code points to glyphs, advances, pair kerning and letter spacing.
// (No ligatures or contextual alternates; scripts that need them are out of scope.)

export interface ShapedGlyph {
  readonly glyph: number;
  /** Pen position of this glyph from the start of the run, in pixels. */
  readonly x: number;
  /** Advance including kerning to the next glyph and letter spacing. */
  readonly advance: number;
  /** UTF-16 index of the character in the run's text. */
  readonly index: number;
}

export interface Shaped {
  readonly glyphs: ReadonlyArray<ShapedGlyph>;
  readonly width: number;
}

const cache = new Map<string, Shaped>();

export function shape(text: string, font: ResolvedFont, letterSpacing: number): Shaped {
  const key = `${font.instance.key}|${font.scale}|${letterSpacing}|${text}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const ids: Array<{ readonly glyph: number; readonly index: number }> = [];
  let index = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    ids.push({ glyph: font.instance.glyphFor(cp), index });
    index += ch.length;
  }
  const glyphs: Array<ShapedGlyph> = [];
  let x = 0;
  ids.forEach((g, i) => {
    const next = ids[i + 1];
    const kern = next ? font.instance.kern(g.glyph, next.glyph) : 0;
    const advance = (font.instance.advance(g.glyph) + kern) * font.scale + letterSpacing;
    glyphs.push({ glyph: g.glyph, x, advance, index: g.index });
    x += advance;
  });
  const shaped = { glyphs, width: x };
  if (cache.size > 20000) cache.clear();
  cache.set(key, shaped);
  return shaped;
}
