// @tongue-core/film/model: what renderers need beyond the authoring API. The markup tree and how to
// walk it, time as the renderer sets it, the motion and color math, asset guards, and where each
// track is at a frame. The engine and the player read this; films never need to.

export {
  node, isNode, isChild, flatten, expand, listOf, originOf, setOrigin, type Origin,
  type Child, type Node, type PropRecord, type ElementNode, type ComponentNode, type FragmentNode, type StageNode, type ShowNode,
  type CameraNode, type ShotNode, type PointerNode, type MoveNode, type ClickNode, type TypingNode, type SayNode, type FillNode,
  type CenterNode, type MaskNode, type MotionBlurNode, type ClipNode, type ClipSource, type TransitionNode, type TrackNode, type FilmNode, type Fit, type Direction, type TransitionStyle,
} from "./markup/node.ts";
export { timeAt, withTime, now, type Now } from "./time/now.ts";
export { frameOf, isAt, isCue, type At, type Cue } from "./time/at.ts";
export { cuesFromJson, cuesToJson, isCues, isVoiceover, keysOf, normalize, type Cues, type CuesJson, type Span, type Word, type Voiceover } from "./time/voiceover.ts";
export { easeOf, bezier, springAt, springDuration, smooth, easeOutPow, type Ease, type EaseFn, type EaseName, type SpringConfig } from "./motion/ease.ts";
export {
  rest, full, mixPose, composePose, isRest, enterSpec, exitSpec, enterLength, exitLength, enterPose, exitPose,
  type Pose, type FullPose, type EnterSpec, type ExitSpec, type EnterPreset, type ExitPreset,
} from "./motion/pose.ts";
export * from "./motion/math.ts";
export { readColor, isColor, transparent, COLOR_FORMS, type Color } from "./color.ts";
export { isAsset, isFontAsset, isImageAsset, isAudioAsset, isVideoAsset, declaredAssets, uniqueAssets, nameOf, type Asset, type FontAsset, type ImageAsset, type AudioAsset, type VideoAsset } from "./assets.ts";
export type { BlendMode, Style, Length, Size, Percent, Justify, Align } from "./style.ts";
export { trackAt, tracksAt, sourceSeconds, allClips, type TrackState, type MediaTiming } from "./timeline/frame.ts";
export { filmRoot } from "./timeline/plan.ts";
export type { FilmPlan, TrackPlan, ClipPlan, TransitionPlan, PlannedSource, TrackKind, MediaInfo } from "./timeline/types.ts";
export type { SceneInstance, SceneDefinition } from "./scene/scene.ts";
