import { useAtomSet } from "@effect/atom-react";
import type * as Atom from "effect/reactivity/Atom";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { TransportAction } from "../timeline/timeline.ts";
import { useTimelineContext } from "./context.tsx";

// Hooks over a timeline. The ones that matter for speed write to the DOM themselves: values that
// change every frame (the playhead, the time) never go through React.

/** Calls `effect` with an atom's value now and whenever it changes, without re-rendering (the
 *  effect writes to the DOM). The latest `effect` is always the one called. */
export function useAtomEffect<A>(atom: Atom.Atom<A>, effect: (value: A) => void): void {
  const { registry } = useTimelineContext();
  const latest = useRef(effect);
  latest.current = effect;
  useLayoutEffect(() => registry.subscribe(atom, (v) => latest.current(v), { immediate: true }), [registry, atom]);
}

/** Like useAtomEffect over two atoms: called with both whenever either changes. */
export function useAtomsEffect<A, B>(a: Atom.Atom<A>, b: Atom.Atom<B>, effect: (a: A, b: B) => void): void {
  const { registry } = useTimelineContext();
  const latest = useRef(effect);
  latest.current = effect;
  useLayoutEffect(() => {
    const run = () => latest.current(registry.get(a), registry.get(b));
    const offA = registry.subscribe(a, run);
    const offB = registry.subscribe(b, run);
    run();
    return () => { offA(); offB(); };
  }, [registry, a, b]);
}

export interface Transport {
  readonly send: (action: TransportAction) => void;
  readonly seek: (frame: number) => void;
  readonly play: () => void;
  readonly pause: () => void;
  readonly toggle: () => void;
  readonly step: (frames: number) => void;
}

/** Sends intents to whatever plays the film (through the timeline's commands). */
export function useTransport(): Transport {
  const { timeline } = useTimelineContext();
  const send = useAtomSet(timeline.commands);
  const dispatch = useCallback((action: TransportAction) => send(action), [send]);
  return useMemo(() => ({
    send: dispatch,
    seek: (frame: number) => dispatch({ type: "seek", frame }),
    play: () => dispatch({ type: "play" }),
    pause: () => dispatch({ type: "pause" }),
    toggle: () => dispatch({ type: "toggle" }),
    step: (frames: number) => dispatch({ type: "step", frames }),
  }), [dispatch]);
}
