import type { Asset, AudioAsset, ImageAsset, VideoAsset } from "../assets.ts";
import type { BlendMode } from "../style.ts";
import type { Ease } from "../motion/ease.ts";
import type { EnterPreset, ExitPreset } from "../motion/pose.ts";
import type { SceneDefinition } from "../scene/scene.ts";
import type { At } from "../time/at.ts";
import type { Cues, Span, Voiceover } from "../time/voiceover.ts";

// The markup tree. JSX builds these nodes and nothing more: function components stay unevaluated
// (`render`) so they can read the time when a frame is drawn, and the timeline nodes (film, track,
// clip, transition) are only data until the film is planned.

export type Child = Node | string | number | boolean | null | undefined | ReadonlyArray<Child>;

/** Raw props from intrinsic JSX elements. TypeScript checked them at the call site; the engine
 *  reads them as unknown values and parses each one. */
export type PropRecord = Readonly<Record<string, unknown>>;

// ---------------------------------------------------------------- markup

export interface ElementNode {
  readonly kind: "element";
  readonly tag: string;
  readonly props: PropRecord;
  readonly children: ReadonlyArray<Child>;
}

export interface ComponentNode {
  readonly kind: "component";
  readonly name: string;
  readonly render: () => Child;
}

export interface FragmentNode {
  readonly kind: "fragment";
  readonly children: ReadonlyArray<Child>;
}

// ---------------------------------------------------------------- inside a scene

export interface StageNode {
  readonly kind: "stage";
  readonly style: PropRecord | null;
  readonly children: ReadonlyArray<Child>;
}

export interface ShowNode {
  readonly kind: "show";
  readonly from: At | null;
  readonly until: At | null;
  readonly enter: EnterPreset;
  readonly exit: ExitPreset;
  /** Frames between the entrances of consecutive children. */
  readonly stagger: number;
  /** Frames for elements with morph keys to travel from where they were before `from`. */
  readonly morphFrames: number;
  /** Frames over which the children open up their space in the layout (0: at once). */
  readonly expand: number;
  readonly children: ReadonlyArray<Child>;
}

export interface CameraNode {
  readonly kind: "camera";
  readonly children: ReadonlyArray<Child>;
  readonly ease: Ease;
  readonly frames: number;
  /** Slow push-in while a shot holds, as zoom gained per second. */
  readonly drift: number;
}

export interface ShotNode {
  readonly kind: "shot";
  readonly at: At;
  /** Ids to frame entirely (with `pad` around them). */
  readonly fit: ReadonlyArray<string>;
  /** Id to center on at `zoom`. */
  readonly focus: string | null;
  readonly zoom: number | null;
  readonly pad: number;
  /** Nudge the framed point, in stage pixels. */
  readonly offset: readonly [number, number];
  readonly frames: number | null;
  readonly ease: Ease | null;
}

export interface PointerNode {
  readonly kind: "pointer";
  readonly from: readonly [number, number];
  readonly sound: boolean;
  readonly steps: ReadonlyArray<Child>;
}

export interface MoveNode {
  readonly kind: "move";
  readonly to: string;
  readonly at: At;
  readonly frames: number;
  /** How far the path bows sideways, as a fraction of its length. */
  readonly arc: number;
  /** Where on the target to land, as fractions of its box (0.5, 0.5 is the center). */
  readonly anchor: readonly [number, number];
}

export interface ClickNode {
  readonly kind: "click";
  readonly at: At;
}

export interface TypingNode {
  readonly kind: "typing";
  readonly text: string;
  /** Type each word while it is spoken. */
  readonly follow: Span | null;
  /** Or start here and type at `cps` characters per second. */
  readonly at: At | null;
  readonly cps: number;
  readonly caret: boolean;
  readonly keys: boolean;
  readonly id: string | null;
  readonly morph: string | null;
  readonly style: PropRecord | null;
}

export interface SayNode {
  readonly kind: "say";
  /** The narration whose words the text is matched against. */
  readonly voice: Cues;
  readonly enter: EnterPreset;
  readonly exit: ExitPreset;
  readonly until: At | null;
  readonly style: PropRecord | null;
  readonly children: ReadonlyArray<Child>;
}

export interface FillNode {
  readonly kind: "fill";
  readonly color: string;
  readonly morph: string | null;
  readonly from: At | null;
  readonly enter: EnterPreset;
}

export interface MaskNode {
  readonly kind: "mask";
  readonly by: Child;
  readonly invert: boolean;
  readonly style: PropRecord | null;
  readonly children: ReadonlyArray<Child>;
}

export interface MotionBlurNode {
  readonly kind: "motion-blur";
  readonly shutter: number;
  readonly samples: number;
  readonly style: PropRecord | null;
  readonly render: () => Child;
}

export interface CenterNode {
  readonly kind: "center";
  readonly style: PropRecord | null;
  readonly children: ReadonlyArray<Child>;
}

// ---------------------------------------------------------------- the timeline

export type Fit = "cover" | "contain";

/** What a clip shows or plays. */
export type ClipSource =
  | { readonly kind: "scene"; readonly scene: SceneDefinition; readonly props: unknown }
  | { readonly kind: "inline"; readonly children: ReadonlyArray<Child> }
  | {
      readonly kind: "video";
      readonly asset: VideoAsset;
      /** Seconds into the file where the clip starts and ends (end: null means "until the file ends"). */
      readonly in: number;
      readonly out: number | null;
      readonly speed: number;
      readonly reverse: boolean;
      /** Hold the `in` frame for the clip's whole duration. */
      readonly freeze: boolean;
      readonly fit: Fit;
    }
  | { readonly kind: "image"; readonly asset: ImageAsset; readonly fit: Fit }
  | {
      readonly kind: "audio";
      readonly asset: AudioAsset;
      readonly in: number;
      readonly out: number | null;
      readonly speed: number;
      /** Decibels. */
      readonly gain: number;
      /** Frames. */
      readonly fadeIn: number;
      readonly fadeOut: number;
    }
  | { readonly kind: "voice"; readonly voice: Voiceover; readonly gain: number; readonly fadeIn: number; readonly fadeOut: number };

export interface ClipNode {
  readonly kind: "clip";
  readonly id: string | null;
  /** Where the clip starts on the film's timeline; null: right after the previous clip on its track. */
  readonly from: At | null;
  readonly duration: number | null;
  readonly until: At | null;
  readonly opacity: number;
  readonly blend: BlendMode;
  readonly source: ClipSource;
}

export type TransitionStyle = "morph" | "fade" | "wipe" | "push" | "dissolve";
/** The pattern a dissolve eats through: "cloud" soft and billowing, "ridged" veined, like a burn. */
export type DissolveNoise = "cloud" | "ridged";
export type Direction = "left" | "right" | "up" | "down";

export interface TransitionNode {
  readonly kind: "transition";
  readonly style: TransitionStyle;
  readonly frames: number;
  readonly ease: Ease;
  /** Morph: what happens to elements with no partner in the other clip. */
  readonly others: { readonly enter: EnterPreset; readonly exit: ExitPreset; readonly stagger: number };
  /** Wipe and push: which way the incoming clip moves. */
  readonly direction: Direction;
  /** Dissolve: the pattern, its size in pixels, and the color of its moving edge. */
  readonly dissolve: { readonly noise: DissolveNoise; readonly size: number; readonly edge: string | null };
}

export interface TrackNode {
  readonly kind: "track";
  readonly id: string | null;
  readonly children: ReadonlyArray<Child>;
}

export interface FilmNode {
  readonly kind: "film";
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly background: string;
  readonly kit: unknown;
  /** The assets to load; null means every asset the film's modules declared. */
  readonly assets: ReadonlyArray<Asset> | null;
  /** Extra frames after the last clip ends. */
  readonly tail: number;
  readonly children: ReadonlyArray<Child>;
}

export type Node =
  | ElementNode
  | ComponentNode
  | FragmentNode
  | StageNode
  | ShowNode
  | CameraNode
  | ShotNode
  | PointerNode
  | MoveNode
  | ClickNode
  | TypingNode
  | SayNode
  | FillNode
  | CenterNode
  | MaskNode
  | MotionBlurNode
  | ClipNode
  | TransitionNode
  | TrackNode
  | FilmNode;

// Nodes are registered when created, so values coming back from untyped calls (a component's
// return value) can be narrowed to Node by membership rather than by trusting their shape.
const nodes = new WeakSet<object>();

export function node<T extends Node>(value: T): T {
  nodes.add(value);
  return value;
}

export const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && nodes.has(v);

export function isChild(v: unknown): v is Child {
  if (v === null || v === undefined || typeof v === "string" || typeof v === "number" || typeof v === "boolean") return true;
  if (Array.isArray(v)) return v.every(isChild);
  return isNode(v);
}

/** Children as a flat list, with fragments, arrays and empty values removed. */
export function flatten(children: Child): ReadonlyArray<Node | string> {
  const out: Array<Node | string> = [];
  const visit = (c: Child) => {
    if (c === null || c === undefined || typeof c === "boolean") return;
    if (typeof c === "string") { if (c.length > 0) out.push(c); return; }
    if (typeof c === "number") { out.push(String(c)); return; }
    if (isNode(c)) {
      if (c.kind === "fragment") c.children.forEach(visit);
      else out.push(c);
      return;
    }
    c.forEach(visit);
  };
  visit(children);
  return out;
}

// ---------------------------------------------------------------- origins

/** Where an element was written: the file and line its JSX is on. */
export interface Origin {
  readonly file: string;
  readonly line: number;
}

// Development builds of JSX pass each element's place in the source (jsxDEV); it is kept beside
// the node, so nodes stay plain data and production builds simply have none.
const origins = new WeakMap<Node, Origin>();

/** Where `node` was written, when the JSX was compiled for development. */
export const originOf = (n: Node): Origin | null => origins.get(n) ?? null;

/** Records where `node` was written (the JSX runtime's job). */
export function setOrigin(n: Node, origin: Origin): void {
  origins.set(n, origin);
}

/** Runs component nodes until none are left (for markup read outside of a frame: the timeline). A
 *  node a component makes is written where the component was, so it takes the component's origin. */
export function expand(children: Child): ReadonlyArray<Node | string> {
  return flatten(children).flatMap((n): ReadonlyArray<Node | string> => {
    if (typeof n === "string" || n.kind !== "component") return [n];
    const made = expand(n.render());
    const origin = origins.get(n);
    if (origin) for (const m of made) if (typeof m !== "string" && !origins.has(m)) origins.set(m, origin);
    return made;
  });
}

export const listOf = (c: Child | undefined): ReadonlyArray<Child> => (c === undefined ? [] : [c]);
