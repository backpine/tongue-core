import type { FullPose, ImageAsset, VideoAsset } from "@tongue-core/film/model";
import type { PathVerb } from "../text/font-types.ts";
import type { Color, Computed, Override, TextStyle } from "../style/computed.ts";
import type { StrokeCap, StrokeJoin } from "../paint/stroke.ts";

// A scene evaluated at one frame: components have run, Show/Typing/Say have resolved their
// state for this frame, and every element has a computed style. Layout reads this tree.

export interface Owner {
  readonly id: string | null;
  readonly morph: string | null;
}

export interface Run {
  readonly text: string;
  readonly style: TextStyle;
  /** Index into the paragraph's `owners`, or -1 for text directly inside the block. */
  readonly owner: number;
  /** How many characters are shown (typing); null shows all. */
  readonly visible: number | null;
}

export interface Caret {
  readonly color: Color;
  readonly opacity: number;
}

export interface SayState {
  /** Pose of each word, in order; words past the end of the list are at rest. */
  readonly words: ReadonlyArray<FullPose>;
}

export interface SvgStroke {
  readonly color: Color;
  readonly width: number;
  readonly cap: StrokeCap;
  readonly join: StrokeJoin;
  /** The stretch of the outline to draw, as fractions of its length. */
  readonly trim: readonly [number, number];
}

export interface SvgPath {
  readonly verbs: ReadonlyArray<PathVerb>;
  readonly fill: Color | null;
  readonly rule: "nonzero" | "evenodd";
  readonly stroke: SvgStroke | null;
}

/** What an image box shows: a photo, or one frame of a video. */
export type Picture =
  | { readonly kind: "image"; readonly asset: ImageAsset }
  | {
      readonly kind: "video";
      readonly asset: VideoAsset;
      /** The frame of the file, in the video's own frame numbering. */
      readonly frame: number;
    };

export const samePicture = (a: Picture, b: Picture): boolean =>
  a.asset === b.asset && (a.kind !== "video" || b.kind !== "video" || a.frame === b.frame);

export type Content =
  | { readonly kind: "boxes"; readonly children: ReadonlyArray<Box> }
  | { readonly kind: "text"; readonly runs: ReadonlyArray<Run>; readonly owners: ReadonlyArray<Owner>; readonly caret: Caret | null; readonly say: SayState | null }
  | { readonly kind: "image"; readonly picture: Picture }
  | { readonly kind: "svg"; readonly view: readonly [number, number, number, number]; readonly paths: ReadonlyArray<SvgPath> };

export interface Box {
  readonly tag: string;
  readonly id: string | null;
  readonly morph: string | null;
  readonly style: Computed;
  readonly hovered: Override | null;
  readonly pressed: Override | null;
  /** Animation from Show (enter/exit), applied around the box's center. */
  readonly pose: FullPose;
  /** Drawn in screen space, ignoring the camera (Fill). */
  readonly screen: boolean;
  /** Fraction of its laid-out height the box takes (Show `expand`); below 1 it clips. */
  readonly grow: number;
  readonly content: Content;
  /** Drawn onto this four-sided shape, in its parent's coordinates. */
  readonly corners?: Quad;
  /** Paints its children as a group instead of one after another. */
  readonly group?: BoxGroup;
}

export type Quad = readonly [readonly [number, number], readonly [number, number], readonly [number, number], readonly [number, number]];

export type BoxGroup =
  | { readonly kind: "mask"; readonly invert: boolean }
  /** Motion blur: its children are the same content at different moments, averaged. */
  | { readonly kind: "samples" };
