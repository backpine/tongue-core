// @tongue-core/film: what films are written with. Scenes, clips, tracks and transitions, the primitives
// scenes are made of, schemas for props and kits, narration, and planning a timeline. Pure
// TypeScript, no dependencies. (Renderers read `@tongue-core/film/model` as well.)

// The timeline
export { Film, Track, Clip, Transition } from "./timeline/components.ts";
export type { FilmProps, TrackProps, ClipProps, SceneClipProps, InlineClipProps, VideoClipProps, ImageClipProps, AudioClipProps, VoiceClipProps, MorphProps, SlideProps } from "./timeline/components.ts";

// Scenes
export { scene, isScene, SceneError, type Scene, type SceneDefinition, type SceneInstance, type SceneSpec, type KitSceneSpec } from "./scene/scene.ts";
export { t } from "./schema/t.ts";
export {
  parse, toJson, fromJson, SchemaError,
  type Schema, type Infer, type Shape, type Fields, type Issue, type ObjectSchema, type KitSchema, type ListSchema, type EnumSchema, type OptionalSchema,
  type Json, type JsonSchema, type AssetLookup, type JsonResult,
} from "./schema/schema.ts";

// Inside a scene
export { Stage, Show, Camera, Shot, Pointer, Typing, Say, Fill, Center, Mask, MotionBlur } from "./scene/primitives.ts";
export type { StageProps, ShowProps, CameraProps, ShotProps, PointerProps, MoveProps, ClickProps, TypingProps, SayProps, FillProps, CenterProps, MaskProps, MotionBlurProps } from "./scene/primitives.ts";
export { now, type Now } from "./time/now.ts";
export { after, before, frameOf, type At, type Cue } from "./time/at.ts";
export { voiceover, narration, cuesToJson, cuesFromJson, CueError, type Voiceover, type VoiceSegment, type Cues, type CuesJson, type VoiceoverOptions, type Span, type Word } from "./time/voiceover.ts";
export { enter, exit, type EnterSpec, type ExitSpec, type EnterPreset, type ExitPreset, type Pose } from "./motion/pose.ts";
export { bezier, springAt, type Ease, type EaseName, type SpringConfig } from "./motion/ease.ts";
export * as math from "./motion/math.ts";
export type { BlendMode, Style, Length, Size, Percent } from "./style.ts";
export type { Corners } from "./jsx-runtime.ts";
export type { Child, Node, Fit, Direction, Origin } from "./markup/node.ts";

// Assets
export { font, image, audio, video, declaredAssets, collectAssets, collectAssetsSync, AssetError, type Asset, type FontAsset, type ImageAsset, type AudioAsset, type VideoAsset } from "./assets.ts";

// Planning
export { planFilm, filmAssets, FilmError, type PlanOptions } from "./timeline/plan.ts";
export { describePlan, summarizePlan, type PlanSummary, type ClipSummary } from "./timeline/describe.ts";
export type { FilmPlan, TrackPlan, ClipPlan, TransitionPlan, PlannedSource, TrackKind, MediaInfo } from "./timeline/types.ts";
