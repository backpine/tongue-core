import { isColor } from "@tongue-core/film/model";
import { Schema } from "effect";

// film.json, version 1: a film's timeline as data. Frames are the unit of every time on the
// timeline; `in` and `out` are seconds into a media file. docs/film-json.md describes every field.
// The types below are what timeline UIs program against; `decodeFilmDoc` turns unknown JSON into
// them.

const ID = /^[a-z][a-z0-9-]*$/;
const HASH = /^[0-9a-f]{64}$/;

/** A track, clip or scene id: lowercase letters, digits and hyphens, starting with a letter. */
export const Id = Schema.String.check(Schema.isPattern(ID, { message: "an id: lowercase letters, digits and hyphens, starting with a letter" }));
const Name = Schema.String.check(Schema.isMinLength(1, { message: "a name (not empty)" }));
/** Film frames from the start (0 or more). */
const Frames = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));
/** A length in frames (more than 0). */
const Length = Schema.Finite.check(Schema.isGreaterThan(0));
const Seconds = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));
const Unit = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));
const Pixels = Schema.Int.check(Schema.isGreaterThan(0));

/** Where something was written in the project: the file and line. */
export const Origin = Schema.NullOr(Schema.Struct({ file: Schema.String, line: Schema.Int.check(Schema.isGreaterThan(0)) }));
export type Origin = typeof Origin.Type;

export const EaseName = Schema.Literals(["linear", "glide", "settle", "snap", "in", "out", "swift"]);
export const Fit = Schema.Literals(["cover", "contain"]);
export const Direction = Schema.Literals(["left", "right", "up", "down"]);

// ---------------------------------------------------------------- the film

export const FilmFacts = Schema.Struct({
  width: Pixels,
  height: Pixels,
  fps: Length,
  /** As written in the film: #rrggbb, rgb(), white… */
  background: Schema.String.check(Schema.makeFilter<string>((s) => isColor(s) || "a color: #rgb, #rrggbb, #rrggbbaa, rgb(), rgba(), black, white or transparent")),
  /** Frames held after the last clip. */
  tail: Frames,
  /** Total frames. */
  length: Pixels,
});
export type FilmFacts = typeof FilmFacts.Type;

// ---------------------------------------------------------------- scenes and assets

/** A scene of the project, used or not: its bundle, and its props as JSON Schema. */
export const SceneDoc = Schema.Struct({
  id: Id,
  /** The source, relative to the project: scenes/<id>.tsx. */
  file: Schema.String,
  /** The bundle, relative to the build: scenes/<id>.<hash>.js. */
  bundle: Schema.String,
  /** SHA-256 of the bundle, hex. */
  hash: Schema.String.check(Schema.isPattern(HASH, { message: "a SHA-256 hash (64 hex digits)" })),
  /** Morph keys it offers to transitions. */
  keys: Schema.Array(Schema.String),
  /** Whether it reads the film's kit. */
  kit: Schema.Boolean,
  /** The assets its bundle declares. */
  assets: Schema.Array(Schema.Struct({ kind: Schema.Literals(["font", "image", "video", "audio"]), name: Name })),
  /** Its props, as JSON Schema. */
  props: Schema.Json,
});
export type SceneDoc = typeof SceneDoc.Type;

const FontDoc = Schema.Struct({
  kind: Schema.Literal("font"),
  name: Name,
  source: Schema.String,
  sha256: Schema.optionalKey(Schema.String),
  prepared: Schema.optionalKey(Schema.String),
  /** The name of the font asset `fontStyle: "italic"` uses. */
  italic: Schema.optionalKey(Name),
});
const SourceOptions = { sha256: Schema.optionalKey(Schema.String), prepared: Schema.optionalKey(Schema.String) };
const ImageDoc = Schema.Struct({ kind: Schema.Literal("image"), name: Name, source: Schema.String, maxSize: Pixels, ...SourceOptions });
const VideoDoc = Schema.Struct({ kind: Schema.Literal("video"), name: Name, source: Schema.String, maxSize: Pixels, ...SourceOptions });
const AudioDoc = Schema.Struct({ kind: Schema.Literal("audio"), name: Name, source: Schema.String, ...SourceOptions });
/** A file the film loads; `source` is relative to the project. Names are unique per kind. */
export const AssetDoc = Schema.Union([FontDoc, ImageDoc, VideoDoc, AudioDoc]);
export type AssetDoc = typeof AssetDoc.Type;

// ---------------------------------------------------------------- clips

/** How a clip combines with the tracks under it; left out when it is "normal". */
const Blend = Schema.Literals(["multiply", "screen", "overlay", "soft-light", "color-dodge", "normal"]);

const placement = {
  id: Id,
  start: Frames,
  duration: Length,
  /** `start + duration`. */
  end: Frames,
  origin: Origin,
};

export const SceneClipDoc = Schema.Struct({
  kind: Schema.Literal("scene"),
  ...placement,
  scene: Id,
  /** Written by the scene's props schema (see `scenes[].props`). */
  props: Schema.Json,
  opacity: Unit,
  blend: Schema.optionalKey(Blend),
});
export type SceneClipDoc = typeof SceneClipDoc.Type;

export const VideoClipDoc = Schema.Struct({
  kind: Schema.Literal("video"),
  ...placement,
  asset: Name,
  in: Seconds,
  out: Seconds,
  speed: Length,
  reverse: Schema.Boolean,
  freeze: Schema.Boolean,
  fit: Fit,
  opacity: Unit,
  blend: Schema.optionalKey(Blend),
});
export type VideoClipDoc = typeof VideoClipDoc.Type;

export const ImageClipDoc = Schema.Struct({ kind: Schema.Literal("image"), ...placement, asset: Name, fit: Fit, opacity: Unit, blend: Schema.optionalKey(Blend) });
export type ImageClipDoc = typeof ImageClipDoc.Type;

/** A spoken word: its text, and when it starts and ends, in frames from the clip's start. */
export const WordDoc = Schema.Struct({ text: Schema.String, start: Frames, end: Frames });
export type WordDoc = typeof WordDoc.Type;

/** The narration an audio clip plays (a `<Clip voice>`): its words. Left out of a plain audio clip. */
export const VoiceDoc = Schema.Struct({ words: Schema.Array(WordDoc) });
export type VoiceDoc = typeof VoiceDoc.Type;

export const AudioClipDoc = Schema.Struct({
  kind: Schema.Literal("audio"),
  ...placement,
  asset: Name,
  in: Seconds,
  out: Seconds,
  speed: Length,
  /** Decibels. */
  gain: Schema.Finite,
  /** Frames. */
  fadeIn: Frames,
  fadeOut: Frames,
  /** Its words, when it plays narration: a player can show what is being said. */
  voice: Schema.optionalKey(VoiceDoc),
});
export type AudioClipDoc = typeof AudioClipDoc.Type;

export const ClipDoc = Schema.Union([SceneClipDoc, VideoClipDoc, ImageClipDoc, AudioClipDoc]);
export type ClipDoc = typeof ClipDoc.Type;

// ---------------------------------------------------------------- transitions

const Pose = Schema.Struct({
  x: Schema.optionalKey(Schema.Finite),
  y: Schema.optionalKey(Schema.Finite),
  scale: Schema.optionalKey(Schema.Finite),
  rotate: Schema.optionalKey(Schema.Finite),
  turn: Schema.optionalKey(Schema.Finite),
  tilt: Schema.optionalKey(Schema.Finite),
  opacity: Schema.optionalKey(Schema.Finite),
  blur: Schema.optionalKey(Schema.Finite),
  brightness: Schema.optionalKey(Schema.Finite),
  iris: Schema.optionalKey(Schema.Finite),
});
const Spring = Schema.Struct({ stiffness: Length, damping: Frames, mass: Schema.optionalKey(Length) });
const EnterDoc = Schema.Union([
  Schema.Literals(["fade", "rise", "pop", "iris", "none"]),
  Schema.Struct({ kind: Schema.Literal("enter"), from: Pose, frames: Schema.optionalKey(Frames), ease: Schema.optionalKey(EaseName), spring: Schema.optionalKey(Spring) }),
]);
const ExitDoc = Schema.Union([
  Schema.Literals(["fade", "drop", "lift", "recede", "none"]),
  Schema.Struct({ kind: Schema.Literal("exit"), to: Pose, frames: Schema.optionalKey(Frames), ease: Schema.optionalKey(EaseName) }),
]);

const joining = {
  /** The clip leaving and the clip arriving, next to each other on one track. */
  from: Id,
  to: Id,
  frames: Length,
  ease: EaseName,
  /** Where `to` starts. */
  start: Frames,
  /** `start + frames`. */
  end: Frames,
  origin: Origin,
};

export const FadeDoc = Schema.Struct({ style: Schema.Literal("fade"), ...joining });
export const DissolveDoc = Schema.Struct({
  style: Schema.Literal("dissolve"),
  ...joining,
  noise: Schema.Literals(["cloud", "ridged"]),
  /** Pixels. */
  size: Length,
  /** The moving edge's color, when it has one. */
  edge: Schema.NullOr(Schema.String),
});
export const SlideDoc = Schema.Struct({ style: Schema.Literals(["wipe", "push"]), ...joining, direction: Direction });
export const MorphDoc = Schema.Struct({
  style: Schema.Literal("morph"),
  ...joining,
  /** What happens to elements with no partner in the other clip. */
  others: Schema.Struct({ enter: EnterDoc, exit: ExitDoc, stagger: Frames }),
  /** Morph keys both scenes declare (null when either declares none). */
  sharedKeys: Schema.NullOr(Schema.Array(Schema.String)),
});
export const TransitionDoc = Schema.Union([FadeDoc, SlideDoc, MorphDoc, DissolveDoc]);
export type TransitionDoc = typeof TransitionDoc.Type;
export type MorphDoc = typeof MorphDoc.Type;

// ---------------------------------------------------------------- tracks and the document

export const TrackDoc = Schema.Struct({
  id: Id,
  kind: Schema.Literals(["visual", "audio"]),
  /** In timeline order. */
  clips: Schema.Array(ClipDoc),
  transitions: Schema.Array(TransitionDoc),
});
export type TrackDoc = typeof TrackDoc.Type;

export const FILM_FORMAT = "tongue.film";
export const FILM_VERSION = 1;

export const FilmDoc = Schema.Struct({
  format: Schema.Literal(FILM_FORMAT),
  version: Schema.Literal(FILM_VERSION),
  film: FilmFacts,
  /** Written by the kit schema the film's scenes declare; null when none declares one. */
  kit: Schema.Json,
  /** That kit schema, as JSON Schema (null with no kit): how to read and edit the kit. */
  kitSchema: Schema.Json,
  scenes: Schema.Array(SceneDoc),
  assets: Schema.Array(AssetDoc),
  /** Bottom to top: later tracks draw over earlier ones. */
  tracks: Schema.Array(TrackDoc),
  /** Things that will work, but probably not as intended. */
  warnings: Schema.Array(Schema.String),
});
export type FilmDoc = typeof FilmDoc.Type;

/** film.json as text: two-space JSON with a final newline, the same bytes for the same film. */
export const formatFilmDoc = (doc: FilmDoc): string => `${JSON.stringify(doc, null, 2)}\n`;
