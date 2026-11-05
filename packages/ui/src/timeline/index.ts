// @tongue-core/ui/timeline: a timeline's state and geometry, without the engine or React. One graph of
// Effect Atoms per timeline (makeTimeline), read through any registry; pure models of the film,
// the view, the ruler, selection and previews underneath it, each usable on its own; and
// connectPlayer, which joins a timeline to a player.

export { makeTimeline, type Timeline, type PlayState, type Range, type Shown, type TimelineReadiness, type TransportAction, type TransportCommand, type Command } from "./timeline.ts";
export { connectPlayer, type PlayerPort } from "./connect.ts";
export { timelineModel, clipAt, clipsIn, transitionsIn, nextEdge, previousEdge, type TimelineModel, type TimelineRow, type TimelineClip, type TimelineTransition } from "./model.ts";
export { initialView, reduceView, fitZoom, maxScroll, frameToX, xToFrame, visibleFrames, frameWindow, sameWindow, MAX_PX_PER_FRAME, type View, type ViewAction, type FrameWindow } from "./view.ts";
export { ruler, stepFor, minorFor, rulerLabel, timecode, LABEL_SPACING, MINOR_SPACING, type Ruler, type Tick } from "./ticks.ts";
export { reduceSelection, emptySelection, type Selection, type SelectionAction } from "./selection.ts";
export { rowItems, rowTransitions, clipInRun, octaveOf, sameRowItems, MIN_CLIP_PX, type RowItem } from "./items.ts";
export { filmstrip, PreviewCache, type PreviewSource, type StripFrame } from "./previews.ts";
export { narration, wordAt, wordsIn, lastStartedBy, type NarrationWord } from "./narration.ts";
export { BUDGETS, type Budgets } from "../budgets.ts";
