import type { BlendMode, Color, FontAsset } from "@tongue-core/film/model";

// Styles as the engine uses them: what `computeStyle` turns an author's Style (from
// @tongue-core/film) into. Lengths are pixels in the film's coordinate space.

export type { Color };


export interface GradientStop {
  readonly offset: number;
  readonly color: Color;
}

export type BackgroundLayer =
  | { readonly kind: "color"; readonly color: Color }
  | { readonly kind: "linear"; readonly angle: number; readonly stops: ReadonlyArray<GradientStop> }
  | { readonly kind: "radial"; readonly circle: boolean; readonly at: readonly [number, number]; readonly stops: ReadonlyArray<GradientStop> };

export interface Shadow {
  readonly x: number;
  readonly y: number;
  readonly blur: number;
  readonly spread: number;
  readonly color: Color;
  /** Cast inside the box instead of outside it. */
  readonly inset: boolean;
}

export interface Side {
  readonly width: number;
  readonly color: Color;
}

export type Dim = { readonly kind: "px"; readonly v: number } | { readonly kind: "pct"; readonly v: number } | { readonly kind: "auto" };

export type GridTrack = { readonly kind: "px"; readonly v: number } | { readonly kind: "fr"; readonly v: number } | { readonly kind: "auto" };

export type Display = "block" | "flex" | "grid" | "stack" | "inline" | "none";

export type FlexAlign = "stretch" | "start" | "center" | "end";
export type FlexJustify = "start" | "center" | "end" | "space-between" | "space-around" | "space-evenly";

export interface LineHeight {
  readonly kind: "multiple" | "px";
  readonly v: number;
}

/** Inherited text properties. */
export interface TextStyle {
  readonly font: FontAsset | null;
  readonly fontSize: number;
  readonly fontWeight: number;
  readonly italic: boolean;
  readonly axes: Readonly<Record<string, number>>;
  readonly shadows: ReadonlyArray<Shadow>;
  readonly lineHeight: LineHeight;
  readonly letterSpacing: number;
  readonly textAlign: "left" | "center" | "right";
  readonly whiteSpace: "normal" | "nowrap" | "pre" | "pre-line";
  readonly color: Color;
}

export interface Transform {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly rotate: number;
  readonly turn: number;
  readonly tilt: number;
  /** Where the box pivots, as fractions of its size. */
  readonly origin: readonly [number, number];
}

export interface Computed {
  readonly display: Display;
  readonly position: "static" | "relative" | "absolute";
  readonly top: Dim;
  readonly right: Dim;
  readonly bottom: Dim;
  readonly left: Dim;
  readonly width: Dim;
  readonly height: Dim;
  readonly minWidth: Dim;
  readonly maxWidth: Dim;
  readonly minHeight: Dim;
  readonly maxHeight: Dim;
  readonly aspectRatio: number | null;
  readonly padding: readonly [number, number, number, number];
  readonly margin: readonly [Dim, Dim, Dim, Dim];
  readonly rowGap: number;
  readonly columnGap: number;
  readonly direction: "row" | "column";
  readonly wrap: boolean;
  readonly justify: FlexJustify;
  readonly align: FlexAlign;
  /** Inline-axis alignment of grid and stack items (from placeItems). */
  readonly justifyItems: FlexAlign;
  readonly alignSelf: FlexAlign | "auto";
  readonly grow: number;
  readonly shrink: number;
  readonly basis: Dim;
  readonly columns: ReadonlyArray<GridTrack>;
  readonly columnSpan: number;
  readonly overflowHidden: boolean;
  readonly zIndex: number;
  readonly background: ReadonlyArray<BackgroundLayer>;
  readonly border: readonly [Side, Side, Side, Side];
  readonly radius: readonly [Dim, Dim, Dim, Dim];
  readonly shadows: ReadonlyArray<Shadow>;
  readonly opacity: number;
  readonly blur: number;
  readonly brightness: number;
  readonly saturate: number;
  /** Camera distance for direct children that turn or tilt; null: they turn alone. */
  readonly perspective: number | null;
  readonly perspectiveOrigin: readonly [number, number];
  readonly contrast: number;
  readonly hueRotate: number;
  readonly blend: BlendMode;
  readonly transform: Transform;
  readonly text: TextStyle;
  readonly textOverflow: "clip" | "ellipsis";
  readonly objectFit: "cover" | "contain" | "fill";
  readonly objectPosition: readonly [number, number];
}

/** What `hovered` and `pressed` may change: paint only, never layout. */
export interface Override {
  readonly background: Color | null;
  readonly color: Color | null;
  readonly borderColor: Color | null;
  readonly scale: number | null;
  readonly opacity: number | null;
  readonly y: number | null;
}
