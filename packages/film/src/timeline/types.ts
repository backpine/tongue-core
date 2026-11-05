import type { Asset, AudioAsset, ImageAsset, VideoAsset } from "../assets.ts";
import type { Color } from "../color.ts";
import type { Ease } from "../motion/ease.ts";
import type { EnterPreset, ExitPreset } from "../motion/pose.ts";
import type { BlendMode } from "../style.ts";
import type { Child, Direction, Fit, Origin, TransitionNode, TransitionStyle } from "../markup/node.ts";
import type { SceneInstance } from "../scene/scene.ts";
import type { Cues } from "../time/voiceover.ts";

// A planned film: the timeline with everything worked out (where each clip starts and ends, what
// it plays, which transitions join which clips, props and kit already checked). Renderers read
// this and nothing else.

export interface FilmPlan {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly background: Color;
  readonly kit: unknown;
  /** Total frames. */
  readonly length: number;
  /** Frames held after the last clip ends (part of `length`). */
  readonly tail: number;
  /** Bottom to top. */
  readonly tracks: ReadonlyArray<TrackPlan>;
  readonly assets: ReadonlyArray<Asset>;
  /** Things that will work, but probably not as intended. */
  readonly warnings: ReadonlyArray<string>;
}

export type TrackKind = "visual" | "audio";

export interface TrackPlan {
  readonly id: string;
  readonly index: number;
  readonly kind: TrackKind;
  /** In timeline order. */
  readonly clips: ReadonlyArray<ClipPlan>;
  readonly transitions: ReadonlyArray<TransitionPlan>;
}

export interface ClipPlan {
  readonly id: string;
  readonly track: string;
  /** Film frames: the clip plays over [start, end), and `end` is `start + duration`. */
  readonly start: number;
  readonly duration: number;
  readonly end: number;
  readonly opacity: number;
  readonly blend: BlendMode;
  readonly source: PlannedSource;
  /** Where the clip was written, when its JSX was compiled for development. */
  readonly origin: Origin | null;
}

export type PlannedSource =
  | { readonly kind: "scene"; readonly name: string; readonly keys: ReadonlyArray<string>; readonly instance: SceneInstance }
  | { readonly kind: "inline"; readonly children: ReadonlyArray<Child> }
  | {
      readonly kind: "video";
      readonly asset: VideoAsset;
      /** Seconds into the file. */
      readonly in: number;
      readonly out: number;
      readonly speed: number;
      readonly reverse: boolean;
      readonly freeze: boolean;
      readonly fit: Fit;
    }
  | { readonly kind: "image"; readonly asset: ImageAsset; readonly fit: Fit }
  | {
      readonly kind: "audio";
      readonly asset: AudioAsset;
      readonly in: number;
      readonly out: number;
      readonly speed: number;
      /** Decibels. */
      readonly gain: number;
      /** Frames. */
      readonly fadeIn: number;
      readonly fadeOut: number;
      /** The narration, for a voice clip: its words, in frames from the clip's start. Null for plain audio. */
      readonly voice: Cues | null;
    };

export interface TransitionPlan {
  readonly style: TransitionStyle;
  readonly frames: number;
  readonly ease: Ease;
  readonly others: { readonly enter: EnterPreset; readonly exit: ExitPreset; readonly stagger: number };
  readonly direction: Direction;
  readonly dissolve: TransitionNode["dissolve"];
  /** The clip leaving (it keeps playing past its end for `frames`) and the clip arriving. */
  readonly from: string;
  readonly to: string;
  /** Film frames: [start, end) is the overlap, starting where the arriving clip starts. */
  readonly start: number;
  readonly end: number;
  /** Morph keys both scenes declare (null when either declares none). */
  readonly sharedKeys: ReadonlyArray<string> | null;
  /** Where the transition was written, when its JSX was compiled for development. */
  readonly origin: Origin | null;
}

/** Media lengths, which planning can't read from the files itself. The SDK passes what import found. */
export interface MediaInfo {
  /** Seconds, or null when unknown. */
  duration(asset: VideoAsset | AudioAsset): number | null;
}
