import type { Asset, AudioAsset, ImageAsset, VideoAsset } from "../assets.ts";
import type { Ease } from "../motion/ease.ts";
import type { BlendMode } from "../style.ts";
import type { EnterPreset, ExitPreset } from "../motion/pose.ts";
import { listOf, node, type Child, type ClipSource, type Direction, type DissolveNoise, type Fit, type Node, type TransitionStyle } from "../markup/node.ts";
import type { Scene } from "../scene/scene.ts";
import type { At } from "../time/at.ts";
import type { Voiceover } from "../time/voiceover.ts";

// The timeline: a film holds tracks, a track holds clips (with transitions between them). These
// components only record what was written; `planFilm` checks it and works out where everything is.
//
//   <Film width={1920} height={1080} fps={30} kit={brand}>
//     <Track id="main">
//       <Clip scene={Intro} props={{ headline }} />
//       <Transition.Morph frames={24} />
//       <Clip scene={Pricing} props={{ plans }} />
//     </Track>
//     <Track id="voice"><Clip voice={vo} /></Track>
//   </Film>

export interface FilmProps {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly background?: string;
  /** What every scene shares (colors, fonts, photos); each scene checks it against its own kit. */
  readonly kit?: unknown;
  /** The assets to load, besides the media its clips play. Default: what the film's modules
   *  declared with font(), image(), audio() and video(). */
  readonly assets?: ReadonlyArray<Asset>;
  /** Frames to hold after the last clip ends. */
  readonly tail?: number;
  readonly children?: Child;
}

/** The root of a film: its size, frame rate, kit and tracks. */
export function Film(p: FilmProps): Node {
  return node({
    kind: "film", width: p.width, height: p.height, fps: p.fps, background: p.background ?? "#000000",
    kit: p.kit, assets: p.assets ?? null, tail: p.tail ?? 0, children: listOf(p.children),
  });
}

export interface TrackProps {
  readonly id?: string;
  readonly children?: Child;
}

/** A layer of the film. Visual tracks stack in order (later ones on top); audio tracks mix. */
export function Track(p: TrackProps): Node {
  return node({ kind: "track", id: p.id ?? null, children: listOf(p.children) });
}

// ---------------------------------------------------------------- clips

interface Placement {
  /** Where the clip starts on the film's timeline. Default: right after the previous clip on its track. */
  readonly from?: At;
  /** Length in frames. Default: the scene's duration, or the media's trimmed length. */
  readonly duration?: number;
  /** Or where it ends, on the film's timeline. */
  readonly until?: At;
  readonly id?: string;
}

interface Visual extends Placement {
  readonly opacity?: number;
  /** How the clip combines with the tracks under it (default "normal"), like grain on "overlay". */
  readonly blend?: BlendMode;
}

/** The fields of the other kinds of clip, ruled out so a clip is exactly one kind. */
interface NoScene { readonly scene?: never; readonly props?: never }
interface NoInline { readonly children?: never }
interface NoVideo { readonly video?: never }
interface NoImage { readonly image?: never }
interface NoAudio { readonly audio?: never }
interface NoVoice { readonly voice?: never }

/** Props are required when the scene has any required prop, optional otherwise. */
type PropsOf<P> = Record<never, never> extends P ? { readonly props?: P } : { readonly props: P };

export type SceneClipProps<P, K> = Visual & NoInline & NoVideo & NoImage & NoAudio & NoVoice & PropsOf<P> & {
  readonly scene: Scene<P, K>;
};

/** Markup written straight into the clip (an anonymous scene); give it a `duration` or `until`. */
export type InlineClipProps = Visual & NoScene & NoVideo & NoImage & NoAudio & NoVoice & {
  readonly children: Child;
};

export type VideoClipProps = Visual & NoScene & NoInline & NoImage & NoAudio & NoVoice & {
  readonly video: VideoAsset;
  /** Seconds into the file to start from (default 0). */
  readonly in?: number;
  /** Seconds into the file to end at (default: the end of the file). */
  readonly out?: number;
  /** Playback speed: 2 is twice as fast, 0.5 slow motion (default 1). */
  readonly speed?: number;
  readonly reverse?: boolean;
  /** Hold the `in` frame for the whole clip. */
  readonly freeze?: boolean;
  /** How the frame fills the film (default "cover"). */
  readonly fit?: Fit;
};

export type ImageClipProps = Visual & NoScene & NoInline & NoVideo & NoAudio & NoVoice & {
  readonly image: ImageAsset;
  readonly fit?: Fit;
};

interface Mix {
  /** Decibels (default 0). */
  readonly gain?: number;
  /** Frames to fade in and out over (default 0). */
  readonly fadeIn?: number;
  readonly fadeOut?: number;
}

export type AudioClipProps = Placement & Mix & NoScene & NoInline & NoVideo & NoImage & NoVoice & {
  readonly audio: AudioAsset;
  readonly in?: number;
  readonly out?: number;
  readonly speed?: number;
};

/** The narration: plays the voiceover's part of its audio file. */
export type VoiceClipProps = Placement & Mix & NoScene & NoInline & NoVideo & NoImage & NoAudio & {
  readonly voice: Voiceover;
};

export type ClipProps<P, K> = SceneClipProps<P, K> | InlineClipProps | VideoClipProps | ImageClipProps | AudioClipProps | VoiceClipProps;

function sourceOf<P, K>(p: ClipProps<P, K>): ClipSource {
  if (p.scene !== undefined) return { kind: "scene", scene: p.scene, props: "props" in p ? p.props : undefined };
  if (p.video !== undefined) {
    return { kind: "video", asset: p.video, in: p.in ?? 0, out: p.out ?? null, speed: p.speed ?? 1, reverse: p.reverse ?? false, freeze: p.freeze ?? false, fit: p.fit ?? "cover" };
  }
  if (p.image !== undefined) return { kind: "image", asset: p.image, fit: p.fit ?? "cover" };
  if (p.audio !== undefined) {
    return { kind: "audio", asset: p.audio, in: p.in ?? 0, out: p.out ?? null, speed: p.speed ?? 1, gain: p.gain ?? 0, fadeIn: p.fadeIn ?? 0, fadeOut: p.fadeOut ?? 0 };
  }
  if (p.voice !== undefined) return { kind: "voice", voice: p.voice, gain: p.gain ?? 0, fadeIn: p.fadeIn ?? 0, fadeOut: p.fadeOut ?? 0 };
  return { kind: "inline", children: listOf(p.children) };
}

/** One piece of the timeline: a scene with its props, a video, an image, audio, the narration,
 *  or markup written inline. Each kind takes only its own props. */
export function Clip<P, K>(p: ClipProps<P, K>): Node {
  return node({
    kind: "clip",
    id: p.id ?? null,
    from: p.from ?? null,
    duration: p.duration ?? null,
    until: p.until ?? null,
    opacity: "opacity" in p ? (p.opacity ?? 1) : 1,
    blend: "blend" in p ? (p.blend ?? "normal") : "normal",
    source: sourceOf(p),
  });
}

// ---------------------------------------------------------------- transitions

interface TransitionProps {
  /** Frames the two clips overlap for (default 24). */
  readonly frames?: number;
  readonly ease?: Ease;
}

export interface MorphProps extends TransitionProps {
  /** What happens to elements with no partner in the other clip. */
  readonly others?: { readonly enter?: EnterPreset; readonly exit?: ExitPreset; readonly stagger?: number };
}

export interface DissolveProps extends TransitionProps {
  /** The pattern it eats through: "cloud" (default), soft and billowing, or "ridged", veined like a burn. */
  readonly noise?: DissolveNoise;
  /** The size of the pattern's features, in pixels (default 220). */
  readonly size?: number;
  /** A color for the moving edge, like an ember's. Default: no edge. */
  readonly edge?: string;
}

export interface SlideProps extends TransitionProps {
  /** Which way the incoming clip moves in (default "left"). */
  readonly direction?: Direction;
}

function transition(style: TransitionStyle, p: TransitionProps, extra: { readonly others?: MorphProps["others"]; readonly direction?: Direction | undefined; readonly dissolve?: DissolveProps }): Node {
  return node({
    kind: "transition",
    style,
    frames: p.frames ?? 24,
    ease: p.ease ?? (style === "morph" ? "glide" : "swift"),
    others: { enter: extra.others?.enter ?? "fade", exit: extra.others?.exit ?? "fade", stagger: extra.others?.stagger ?? 0 },
    direction: extra.direction ?? "left",
    dissolve: { noise: extra.dissolve?.noise ?? "cloud", size: extra.dissolve?.size ?? 220, edge: extra.dissolve?.edge ?? null },
  });
}

/** Placed between two clips on a track: the second clip takes over through it. */
export const Transition = {
  /** Elements with the same morph key in both clips travel from one to the other (position, size,
   *  color, shape); the rest leave and arrive with the `others` presets. */
  Morph: (p: MorphProps): Node => transition("morph", p, { others: p.others }),
  /** A crossfade. */
  Fade: (p: TransitionProps): Node => transition("fade", p, {}),
  /** The incoming clip is revealed by an edge moving across. */
  Wipe: (p: SlideProps): Node => transition("wipe", p, { direction: p.direction }),
  /** The incoming clip pushes the outgoing one out of the frame. */
  Push: (p: SlideProps): Node => transition("push", p, { direction: p.direction }),
  /** The incoming clip appears through a pattern of noise that eats away the outgoing one. */
  Dissolve: (p: DissolveProps): Node => transition("dissolve", p, { dissolve: p }),
};
