import type { Ease } from "../motion/ease.ts";
import type { EnterPreset, ExitPreset } from "../motion/pose.ts";
import { listOf, node, type Child, type Node } from "../markup/node.ts";
import type { Style } from "../style.ts";
import type { At } from "../time/at.ts";
import type { Cues, Span } from "../time/voiceover.ts";

// The primitives scenes are made of. Each records its props as a node; the engine gives them
// meaning frame by frame. Every moment (`from`, `at`, `until`) is in the scene's own frames.

const idOf = (s: string) => (s.startsWith("#") ? s.slice(1) : s);

export interface StageProps {
  readonly style?: Style;
  readonly children?: Child;
}

/** A scene's world: a full-frame box the camera looks at. */
export function Stage(p: StageProps): Node {
  return node({ kind: "stage", style: p.style ?? null, children: listOf(p.children) });
}

export interface ShowProps {
  /** Appears here (with `enter`). */
  readonly from?: At;
  /** Leaves here (with `exit`). */
  readonly until?: At;
  readonly enter?: EnterPreset;
  readonly exit?: ExitPreset;
  /** Frames between the entrances of consecutive children. */
  readonly stagger?: number;
  /** Frames for keyed elements to travel from where they were just before `from`. */
  readonly morphFrames?: number;
  /** Frames over which the children open (and on exit, close) their space in the layout. */
  readonly expand?: number;
  readonly children?: Child;
}

/** Children that appear and leave at given moments. */
export function Show(p: ShowProps): Node {
  return node({
    kind: "show",
    from: p.from ?? null,
    until: p.until ?? null,
    enter: p.enter ?? "none",
    exit: p.exit ?? "none",
    stagger: p.stagger ?? 0,
    morphFrames: p.morphFrames ?? 18,
    expand: p.expand ?? 0,
    children: listOf(p.children),
  });
}

export interface CameraProps {
  readonly ease?: Ease;
  /** Default length of a move between shots. */
  readonly frames?: number;
  /** Slow push-in while a shot holds (zoom gained per second, e.g. 0.02). */
  readonly drift?: number;
  /** Shots, and the world they look at. */
  readonly children?: Child;
}

/** Frames the scene's world: shots say what to look at, and when. */
export function Camera(p: CameraProps): Node {
  return node({ kind: "camera", children: listOf(p.children), ease: p.ease ?? "glide", frames: p.frames ?? 30, drift: p.drift ?? 0 });
}

export interface ShotProps {
  readonly at: At;
  /** Frame these elements entirely. */
  readonly fit?: string | ReadonlyArray<string>;
  /** Center on this element… */
  readonly focus?: string;
  /** …at this zoom (1 = the stage fills the frame). */
  readonly zoom?: number;
  /** Space around a fit, in stage pixels. */
  readonly pad?: number;
  readonly offset?: readonly [number, number];
  readonly frames?: number;
  readonly ease?: Ease;
}

export function Shot(p: ShotProps): Node {
  const fit = p.fit === undefined ? [] : typeof p.fit === "string" ? [p.fit] : p.fit;
  return node({
    kind: "shot",
    at: p.at,
    fit: fit.map(idOf),
    focus: p.focus === undefined ? null : idOf(p.focus),
    zoom: p.zoom ?? null,
    pad: p.pad ?? 48,
    offset: p.offset ?? [0, 0],
    frames: p.frames ?? null,
    ease: p.ease ?? null,
  });
}

export interface MoveProps {
  /** The id of the element to move to. */
  readonly to: string;
  /** When the move starts. */
  readonly at: At;
  readonly frames?: number;
  readonly arc?: number;
  /** Where on the target to land, as fractions of its box. */
  readonly anchor?: readonly [number, number];
}

export interface ClickProps {
  readonly at: At;
}

export interface PointerProps {
  /** Starting position in stage pixels. */
  readonly from: readonly [number, number];
  /** Play a click sound on each click (default true). */
  readonly sound?: boolean;
  /** Its moves and clicks. */
  readonly children?: Child;
}

/** A mouse pointer. Its moves target elements by id; hover and press states follow it. */
export const Pointer = Object.assign(
  function Pointer(p: PointerProps): Node {
    return node({ kind: "pointer", from: p.from, sound: p.sound ?? true, steps: listOf(p.children) });
  },
  {
    Move(p: MoveProps): Node {
      return node({ kind: "move", to: idOf(p.to), at: p.at, frames: p.frames ?? 16, arc: p.arc ?? 0.12, anchor: p.anchor ?? [0.5, 0.5] });
    },
    Click(p: ClickProps): Node {
      return node({ kind: "click", at: p.at });
    },
  },
);

export interface TypingProps {
  readonly children: string;
  /** Type each word while it is spoken. */
  readonly follow?: Span;
  /** Or start here, at `cps` characters per second. */
  readonly at?: At;
  readonly cps?: number;
  readonly caret?: boolean;
  /** One key sound per character. */
  readonly keys?: boolean;
  readonly id?: string;
  readonly morph?: string;
  readonly style?: Style;
}

/** Text that is typed out, with the voice or at a steady rate. It is laid out up to the end of the
 *  word being typed, so a word never jumps to the next line halfway through. */
export function Typing(p: TypingProps): Node {
  return node({
    kind: "typing",
    text: p.children,
    follow: p.follow ?? null,
    at: p.at ?? null,
    cps: p.cps ?? 18,
    caret: p.caret ?? false,
    keys: p.keys ?? false,
    id: p.id ?? null,
    morph: p.morph ?? null,
    style: p.style ?? null,
  });
}

export interface SayProps {
  /** The narration the words are matched against (usually the scene's voice segment). */
  readonly voice: Cues;
  /** How each word arrives, on the frame it is spoken. */
  readonly enter?: EnterPreset;
  /** How the line leaves, just before the next Say begins (or at `until`). */
  readonly exit?: ExitPreset;
  readonly until?: At;
  readonly style?: Style;
  readonly children?: Child;
}

/** On-screen words that appear as they are spoken. */
export function Say(p: SayProps): Node {
  return node({ kind: "say", voice: p.voice, enter: p.enter ?? "pop", exit: p.exit ?? "fade", until: p.until ?? null, style: p.style ?? null, children: listOf(p.children) });
}

export interface FillProps {
  readonly color: string;
  /** Grow out of the element with this morph key in the previous clip. */
  readonly morph?: string;
  readonly from?: At;
  readonly enter?: EnterPreset;
}

/** A full-frame color, drawn in screen space. */
export function Fill(p: FillProps): Node {
  return node({ kind: "fill", color: p.color, morph: p.morph ?? null, from: p.from ?? null, enter: p.enter ?? "none" });
}

export interface MaskProps {
  /** Markup used only for its shape, never seen itself. Children show where it is opaque, fade where
   *  it is partly transparent and are hidden where it is empty. Text, a path, a gradient or an image
   *  with transparency all work, and it animates like any other markup. */
  readonly by: Child;
  /** Cut the shape out instead: children show everywhere except inside it. */
  readonly invert?: boolean;
  /** The mask's own box. By default it fills its parent; an element's styles (position, size,
   *  transforms, opacity, blend) apply to the masked result. */
  readonly style?: Style;
  /** What gets masked. Children and `by` each stack on top of each other, filling the mask's box. */
  readonly children?: Child;
}

/** Shows its children only through the shape of `by`. */
export function Mask(p: MaskProps): Node {
  return node({ kind: "mask", by: p.by, invert: p.invert ?? false, style: p.style ?? null, children: listOf(p.children) });
}

export interface MotionBlurProps {
  /** Runs once per sample, each at its own moment: read `now()` inside it. A value worked out
   *  outside it was worked out once, and wouldn't move between samples. */
  readonly render: () => Child;
  /** How long the shutter stays open, in degrees: 360 is a whole frame, 180 (default) half of one. */
  readonly shutter?: number;
  /** Moments to average, 2 to 64 (default 8). Each draws everything inside once, so more is smoother
   *  and proportionally slower. Fast moves need more, or the steps show. */
  readonly samples?: number;
  /** The box the result is drawn in. By default it fills its parent. */
  readonly style?: Style;
}

/** Real motion blur for what `render` draws: fast movement smears along its path, still things stay
 *  sharp. Footage can't go inside: it has its own. Nor can a Camera or a Pointer: they belong to
 *  the scene. Morph keys inside are ignored. */
export function MotionBlur(p: MotionBlurProps): Node {
  return node({ kind: "motion-blur", shutter: p.shutter ?? 180, samples: p.samples ?? 8, style: p.style ?? null, render: p.render });
}

export interface CenterProps {
  readonly style?: Style;
  readonly children?: Child;
}

/** A full-frame layer that centers its children on top of each other. */
export function Center(p: CenterProps): Node {
  return node({ kind: "center", style: p.style ?? null, children: listOf(p.children) });
}
