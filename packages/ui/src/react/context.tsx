/** @jsxImportSource react */
import { RegistryContext } from "@effect/atom-react";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { PreviewCache, type PreviewSource } from "../timeline/previews.ts";
import type { Timeline } from "../timeline/timeline.ts";

// Where the primitives find their timeline: a provider with the timeline, the registry its atoms
// live in (the app's, so it can join a player to the same one), and the cache of preview pictures.

export interface TimelineContextValue {
  readonly timeline: Timeline;
  readonly registry: AtomRegistry.AtomRegistry;
  /** Filmstrip pictures, when something draws them (a player). */
  readonly previews: PreviewCache | null;
}

const TimelineContext = createContext<TimelineContextValue | null>(null);

/** Filmstrip pictures this many pixels wide. */
export const THUMB_WIDTH = 96;

export function TimelineProvider(props: {
  readonly timeline: Timeline;
  readonly registry: AtomRegistry.AtomRegistry;
  /** Draws filmstrip pictures (the player). */
  readonly previews?: PreviewSource | null;
  /** Changes when the pictures are out of date (a film loaded again after a rebuild): a fresh cache. */
  readonly previewsVersion?: string | number;
  readonly children?: ReactNode;
}) {
  const { timeline, registry, previews = null, previewsVersion } = props;
  const cache = useMemo(() => (previews ? new PreviewCache(previews, THUMB_WIDTH) : null), [previews, previewsVersion]);
  // The cache a new one replaces lets its pictures go.
  useEffect(() => () => cache?.reset(null), [cache]);
  const value = useMemo((): TimelineContextValue => ({ timeline, registry, previews: cache }), [timeline, registry, cache]);
  return (
    <RegistryContext.Provider value={registry}>
      <TimelineContext.Provider value={value}>{props.children}</TimelineContext.Provider>
    </RegistryContext.Provider>
  );
}

export function useTimelineContext(): TimelineContextValue {
  const value = useContext(TimelineContext);
  if (!value) throw new Error("Timeline primitives need a <TimelineProvider> around them.");
  return value;
}

export const useTimeline = (): Timeline => useTimelineContext().timeline;
