import type { FontAsset } from "./assets.ts";

// The style subset authors write. Lengths are pixels in the film's coordinate space. Transforms
// and filters are typed fields rather than CSS strings, so they can be animated and checked.
// (How the engine computes these into boxes is the engine's business.)

export type Percent = `${number}%`;
export type Length = number | Percent;
export type Size = Length | "auto";
export type Justify = "flex-start" | "center" | "flex-end" | "space-between" | "space-around" | "space-evenly" | "start" | "end";
/** How an element's pixels combine with what is under it, inside the nearest element that has its
 *  own opacity, blur or blend (or the whole frame). */
export type BlendMode = "normal" | "multiply" | "screen" | "overlay" | "soft-light" | "color-dodge";
export type Align = "stretch" | "flex-start" | "center" | "flex-end" | "start" | "end";

// A type alias (not an interface) so a Style is assignable to a plain record of props.
export type Style = {
  /** `stack` overlaps all children in one cell, aligned by alignItems/justifyContent. */
  readonly display?: "block" | "flex" | "grid" | "stack" | "inline" | "none";
  readonly position?: "relative" | "absolute";
  readonly inset?: Length;
  readonly top?: Length;
  readonly right?: Length;
  readonly bottom?: Length;
  readonly left?: Length;
  readonly width?: Size;
  readonly height?: Size;
  readonly minWidth?: Length;
  readonly maxWidth?: Length;
  readonly minHeight?: Length;
  readonly maxHeight?: Length;
  readonly aspectRatio?: number;
  /** One to four values: `12`, `"12px 20px"`. */
  readonly padding?: number | string;
  readonly paddingTop?: number;
  readonly paddingRight?: number;
  readonly paddingBottom?: number;
  readonly paddingLeft?: number;
  /** One to four values; `auto` centers horizontally in block and flex layout. */
  readonly margin?: number | string;
  readonly marginTop?: number | "auto";
  readonly marginRight?: number | "auto";
  readonly marginBottom?: number | "auto";
  readonly marginLeft?: number | "auto";
  readonly gap?: number;
  readonly rowGap?: number;
  readonly columnGap?: number;
  readonly flexDirection?: "row" | "column";
  readonly flexWrap?: "nowrap" | "wrap";
  readonly justifyContent?: Justify;
  readonly alignItems?: Align;
  readonly alignSelf?: Align | "auto";
  readonly flex?: number;
  readonly flexGrow?: number;
  readonly flexShrink?: number;
  readonly flexBasis?: Size;
  /** Tracks of `px`, `fr` and `auto`, with `repeat(n, track)`. */
  readonly gridTemplateColumns?: string;
  /** `"span 2"` */
  readonly gridColumn?: string;
  readonly placeItems?: "center" | "start" | "end" | "stretch";
  readonly overflow?: "visible" | "hidden";
  readonly zIndex?: number;
  /** A color, or one or more `linear-gradient()` / `radial-gradient()` layers. */
  readonly background?: string;
  readonly border?: string;
  readonly borderTop?: string;
  readonly borderRight?: string;
  readonly borderBottom?: string;
  readonly borderLeft?: string;
  readonly borderRadius?: Length | string;
  /** CSS box-shadow list, like `"0 12px 32px rgba(0,0,0,0.3)"`. Add `inset` to a shadow to cast it
   *  inside the box, for bevels and recesses. */
  readonly boxShadow?: string;
  readonly opacity?: number;
  readonly color?: string;
  readonly blur?: number;
  readonly brightness?: number;
  readonly saturate?: number;
  /** 1 is unchanged, 0 flat grey, above 1 punchier. */
  readonly contrast?: number;
  /** Rotates every color around the color wheel, in degrees. */
  readonly hueRotate?: number;
  /** How this element combines with what is under it (default "normal"). */
  readonly blend?: BlendMode;
  readonly x?: number;
  readonly y?: number;
  readonly scale?: number;
  readonly rotate?: number;
  readonly turn?: number;
  readonly tilt?: number;
  /** The camera distance, in pixels, for this element's direct children that `turn` or `tilt`:
   *  smaller is more dramatic. They share one vanishing point, like one view of one room. Without
   *  it, each element turns alone at a distance of 1800. */
  readonly perspective?: number;
  /** That vanishing point, as fractions of this element's box. Default `[0.5, 0.5]`. */
  readonly perspectiveOrigin?: readonly [number, number];
  /** The point `scale`, `rotate`, `turn` and `tilt` pivot on, as fractions of the box: `[0, 0]` is
   *  its top left, `[1, 0.5]` the middle of its right edge. Default `[0.5, 0.5]`, its center. */
  readonly transformOrigin?: readonly [number, number];
  readonly fontFamily?: FontAsset;
  readonly fontSize?: number;
  readonly fontWeight?: number;
  /** "italic" needs a font with an italic file: `font("Serif.ttf", { italic: "Serif-Italic.ttf" })`. */
  readonly fontStyle?: "normal" | "italic";
  /** Sets a variable font's own axes, like `{ SOFT: 100, WONK: 0 }`. Animate them like any number.
   *  `fontWeight` already drives `wght`, and `fontSize` drives `opsz` unless it is set here. They are
   *  inherited until a child changes `fontFamily`, which starts without them. */
  readonly fontAxes?: Readonly<Record<string, number>>;
  /** CSS text-shadow list, like `"0 2px 40px rgba(0,0,0,0.45)"`: x, y, blur and a color. Inherited. */
  readonly textShadow?: string;
  /** A multiple of the font size, or `"24px"`. */
  readonly lineHeight?: number | `${number}px`;
  readonly letterSpacing?: number;
  readonly textAlign?: "left" | "center" | "right";
  readonly whiteSpace?: "normal" | "nowrap" | "pre" | "pre-line";
  readonly textOverflow?: "clip" | "ellipsis";
  readonly objectFit?: "cover" | "contain" | "fill";
  /** Where a cover/contain image is anchored, as fractions: `[0.5, 0.3]`. */
  readonly objectPosition?: readonly [number, number];
};
