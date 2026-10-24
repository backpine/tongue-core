// The contract between the font reader (ttf.ts, woff2.ts, variation.ts) and the text engine.
// Everything is in font units unless a name says otherwise; outlines are y-up.

export type PathVerb =
  | { readonly kind: "move"; readonly x: number; readonly y: number }
  | { readonly kind: "line"; readonly x: number; readonly y: number }
  | { readonly kind: "quad"; readonly cx: number; readonly cy: number; readonly x: number; readonly y: number }
  | { readonly kind: "cubic"; readonly c1x: number; readonly c1y: number; readonly c2x: number; readonly c2y: number; readonly x: number; readonly y: number }
  | { readonly kind: "close" };

export interface FontMetrics {
  readonly unitsPerEm: number;
  /** Distance from the baseline up to the top of the line box (hhea ascender), positive. */
  readonly ascender: number;
  /** Distance from the baseline down (hhea descender), negative. */
  readonly descender: number;
  readonly lineGap: number;
  readonly capHeight: number;
  readonly xHeight: number;
}

export interface VariationAxis {
  readonly tag: string;
  readonly min: number;
  readonly defaultValue: number;
  readonly max: number;
}

/** One parsed font file, possibly variable. */
export interface FontFile {
  readonly familyName: string;
  readonly axes: ReadonlyArray<VariationAxis>;
  /** A static instance at these axis settings (user units, e.g. `{ wght: 800, opsz: 32 }`).
   *  Missing axes take their default; values are clamped to the axis range. Instances are cached. */
  instance(settings: Readonly<Record<string, number>>): FontInstance;
}

/** A font at one point in its design space: everything the shaper and rasterizer need. */
export interface FontInstance {
  /** Stable, unique across all loaded fonts and settings, e.g. "Inter wght=800 opsz=32". */
  readonly key: string;
  readonly metrics: FontMetrics;
  /** Glyph id for a Unicode code point; 0 (.notdef) when the font has none. */
  glyphFor(codePoint: number): number;
  /** Advance width, with variations applied. */
  advance(glyph: number): number;
  /** Pair kerning to add after `left` when followed by `right` (GPOS pair adjustment, or `kern`). */
  kern(left: number, right: number): number;
  /** The glyph's outline with variations applied, y-up. Composite glyphs are flattened. Cached. */
  outline(glyph: number): ReadonlyArray<PathVerb>;
}
