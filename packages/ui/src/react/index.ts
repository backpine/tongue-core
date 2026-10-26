// @tongue-core/ui/react: unstyled primitives and hooks for a film's interface, over @tongue-core/ui/player
// and @tongue-core/ui/timeline. Every element has data-* attributes to style by; positions are CSS
// variables (frames) times the zoom (--tl-ppf), so zooming and scrolling never render React, and
// the playhead and timecode write to their own elements.

export { TimelineProvider, useTimeline, useTimelineContext, THUMB_WIDTH, type TimelineContextValue } from "./context.tsx";
export { useAtomEffect, useAtomsEffect, useTransport, type Transport } from "./hooks.ts";
export { Timeline, Root, Scroller, Ruler, Rows, Row, Clip, Run, Transition, Playhead, Ready, PlayRange, Timecode, Filmstrip } from "./timeline.tsx";
export { usePlayer } from "./player.ts";
export { useTimelineKeys } from "./keys.ts";
