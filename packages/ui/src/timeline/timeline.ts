import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import type { FilmDoc } from "@tongue-core/project/doc";
import { clipsIn, nextEdge, previousEdge, timelineModel, transitionsIn, type TimelineClip, type TimelineModel, type TimelineRow, type TimelineTransition } from "./model.ts";
import { octaveOf, rowItems, rowTransitions, sameRowItems, type RowItem } from "./items.ts";
import { emptySelection, reduceSelection, type Selection, type SelectionAction } from "./selection.ts";
import { ruler, type Ruler } from "./ticks.ts";
import { frameWindow, initialView, reduceView, sameWindow, type FrameWindow, type View, type ViewAction } from "./view.ts";

// A timeline's state, as Effect Atoms: one graph per timeline, made by makeTimeline and read
// through any registry (a bare one in tests, React's in an app). What each part costs is decided
// here, by what it depends on:
//
//   doc → model           the film.json and its indexes: rebuilt only when a new document arrives
//   view → zoom, window    zoom on its own; the window moves in power-of-two steps of frames
//   window → visibleClips  the clips in a row's window: an array that stays the same while scrolling
//   window, octave → items what a row draws: clips, and runs of clips too narrow to draw alone
//   window, zoom → ruler   ticks that change when the window or the step does
//   playhead, playState    reports from the player, read by the few leaves that draw them
//   commands               intents (seek, play, step to the next edit…) as numbered commands, for
//                          whatever plays the film to carry out; never written by reports
//
// Writes are intents reduced by pure functions (view.ts, selection.ts); an intent that changes
// nothing returns the same value, so nothing that reads it wakes.

export type PlayState = "paused" | "buffering" | "playing";

export interface Range {
  /** Frames [from, to], inclusive. */
  readonly from: number;
  readonly to: number;
}

/** What is on screen: the frame, and whether it is the playhead's, sharp and exact. */
export interface Shown {
  readonly frame: number;
  readonly exact: boolean;
}

/** What is loaded: the stretches whose frames can all be drawn, and how far along loading is. */
export interface TimelineReadiness {
  readonly streaming?: boolean;
  readonly ranges: ReadonlyArray<{ readonly from: number; readonly to: number }>;
  readonly files: number;
  readonly ready: number;
  readonly failed: number;
  readonly bytes: number;
  readonly bytesReady: number;
}

/** Intents for whatever plays the film. Relative ones are resolved against what it last reported. */
export type TransportAction =
  | { readonly type: "seek"; readonly frame: number }
  | { readonly type: "step"; readonly frames: number }
  | { readonly type: "nextEdge" }
  | { readonly type: "previousEdge" }
  | { readonly type: "start" }
  | { readonly type: "end" }
  | { readonly type: "play" }
  | { readonly type: "pause" }
  | { readonly type: "toggle" }
  | { readonly type: "playbackRate"; readonly rate: number }
  | { readonly type: "range"; readonly from: number; readonly to: number }
  | { readonly type: "clearRange" };

/** What a player is told to do. */
export type TransportCommand =
  | { readonly type: "seek"; readonly frame: number }
  | { readonly type: "play" }
  | { readonly type: "pause" }
  | { readonly type: "playbackRate"; readonly rate: number }
  | { readonly type: "range"; readonly from: number; readonly to: number }
  | { readonly type: "clearRange" };

/** A command and its number: every command is new, even one equal to the last (seek here again). */
export interface Command {
  readonly seq: number;
  readonly command: TransportCommand;
}

export interface Timeline {
  readonly doc: Atom.Writable<FilmDoc | null>;
  readonly model: Atom.Atom<TimelineModel | null>;
  readonly rows: Atom.Atom<ReadonlyArray<TimelineRow>>;
  readonly view: Atom.Writable<View, ViewAction>;
  /** Pixels per frame. */
  readonly zoom: Atom.Atom<number>;
  readonly window: Atom.Atom<FrameWindow>;
  readonly visibleClips: (row: string) => Atom.Atom<ReadonlyArray<TimelineClip>>;
  readonly visibleTransitions: (row: string) => Atom.Atom<ReadonlyArray<TimelineTransition>>;
  /** The zoom's octave (the power of two at or below it): what a row draws changes only with it. */
  readonly octave: Atom.Atom<number>;
  /** What a row draws: clips, runs of narrow ones, and the transitions wide enough to see. */
  readonly items: (row: string) => Atom.Atom<ReadonlyArray<RowItem>>;
  readonly drawnTransitions: (row: string) => Atom.Atom<ReadonlyArray<TimelineTransition>>;
  readonly ruler: Atom.Atom<Ruler>;
  readonly selection: Atom.Writable<Selection, SelectionAction>;
  /** The clip under the pointer. */
  readonly hover: Atom.Writable<string | null>;
  /** Reports, from whatever plays the film. */
  readonly playhead: Atom.Writable<number>;
  readonly playState: Atom.Writable<PlayState>;
  readonly playbackRate: Atom.Writable<number>;
  readonly range: Atom.Writable<Range | null>;
  readonly shown: Atom.Writable<Shown | null>;
  readonly readiness: Atom.Writable<TimelineReadiness | null>;
  /** Intents in, numbered commands out. */
  readonly commands: Atom.Writable<Command | null, TransportAction>;
}

const NO_ROWS: ReadonlyArray<TimelineRow> = [];
const NONE: ReadonlyArray<never> = [];

/** Lists of the same items (by reference) in the same order are the same list. */
function sameItems<T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** State that outlives its readers: a report written while nothing draws it is still there later. */
const state = <A>(initial: A): Atom.Writable<A> => Atom.keepAlive(Atom.make(initial));

export function makeTimeline(): Timeline {
  const doc = state<FilmDoc | null>(null);
  const model = Atom.make((get) => {
    const d = get(doc);
    return d ? timelineModel(d) : null;
  });
  const rows = Atom.map(model, (m) => m?.rows ?? NO_ROWS);
  const length = Atom.map(model, (m) => m?.length ?? 0);

  // The view is its own state; a new document only changes what it can scroll over.
  const view: Atom.Writable<View, ViewAction> = Atom.keepAlive(Atom.writable(
    (get) => {
      const previous = Option.getOrElse(get.self<View>(), () => initialView());
      return reduceView(previous, { type: "length", length: get(length) });
    },
    (ctx, action) => ctx.setSelf(reduceView(ctx.get(view), action)),
  ));
  const zoom = Atom.map(view, (v) => v.pxPerFrame);
  const window = Atom.make((get) => frameWindow(get(view))).pipe(Atom.withEquality(sameWindow));

  const rowOf = (m: TimelineModel | null, id: string) => m?.rows.find((r) => r.id === id) ?? null;
  const visibleClips = Atom.family((row: string) =>
    Atom.make((get): ReadonlyArray<TimelineClip> => {
      const r = rowOf(get(model), row);
      const w = get(window);
      return r ? clipsIn(r, w.from, w.to) : NONE;
    }).pipe(Atom.withEquality<ReadonlyArray<TimelineClip>>(sameItems)));
  const visibleTransitions = Atom.family((row: string) =>
    Atom.make((get): ReadonlyArray<TimelineTransition> => {
      const r = rowOf(get(model), row);
      const w = get(window);
      return r ? transitionsIn(r, w.from, w.to) : NONE;
    }).pipe(Atom.withEquality<ReadonlyArray<TimelineTransition>>(sameItems)));

  const ticks = Atom.make((get) => ruler(get(window), get(zoom), get(model)?.fps ?? 30)).pipe(
    Atom.withEquality((a: Ruler, b: Ruler) => a.step === b.step && a.minor === b.minor && a.ticks.length === b.ticks.length && a.ticks[0]?.frame === b.ticks[0]?.frame),
  );

  // Selection is its own state too; a rebuild drops clips that are gone.
  const selection: Atom.Writable<Selection, SelectionAction> = Atom.keepAlive(Atom.writable(
    (get) => {
      const previous = Option.getOrElse(get.self<Selection>(), () => emptySelection);
      const m = get(model);
      return m ? reduceSelection(previous, { type: "keep", existing: new Set(m.clips.keys()) }) : previous;
    },
    (ctx, action) => ctx.setSelf(reduceSelection(ctx.get(selection), action)),
  ));

  const octave = Atom.map(zoom, octaveOf);
  const selectedIds = Atom.make((get) => get(selection).ids);
  const items = Atom.family((row: string) =>
    Atom.make((get): ReadonlyArray<RowItem> => {
      const r = rowOf(get(model), row);
      return r ? rowItems(r, get(window), get(octave), get(selectedIds)) : NONE;
    }).pipe(Atom.withEquality(sameRowItems)));
  const drawnTransitions = Atom.family((row: string) =>
    Atom.make((get): ReadonlyArray<TimelineTransition> => {
      const r = rowOf(get(model), row);
      return r ? rowTransitions(r, get(window), get(octave)) : NONE;
    }).pipe(Atom.withEquality<ReadonlyArray<TimelineTransition>>(sameItems)));

  const playhead = state(0);
  const playState = state<PlayState>("paused");
  const playbackRate = state(1);
  const range = state<Range | null>(null);

  const commands: Atom.Writable<Command | null, TransportAction> = Atom.keepAlive(Atom.writable(
    (get) => Option.getOrElse(get.self<Command | null>(), () => null),
    (ctx, action) => {
      const m = ctx.get(model);
      const last = Math.max(0, (m?.length ?? 1) - 1);
      const at = ctx.get(playhead);
      const resolved = ((): TransportCommand | null => {
        switch (action.type) {
          // Before a film there's no end to keep a seek inside: the player starts the film there.
          case "seek": return { type: "seek", frame: Math.max(0, m ? Math.min(last, Math.round(action.frame)) : Math.round(action.frame)) };
          case "step": return { type: "seek", frame: Math.max(0, Math.min(last, at + Math.round(action.frames))) };
          case "nextEdge": return m ? { type: "seek", frame: Math.min(last, nextEdge(m, at)) } : null;
          case "previousEdge": return m ? { type: "seek", frame: previousEdge(m, at) } : null;
          case "start": return { type: "seek", frame: 0 };
          case "end": return { type: "seek", frame: last };
          case "play": return { type: "play" };
          case "pause": return { type: "pause" };
          case "toggle": return { type: ctx.get(playState) === "paused" ? "play" : "pause" };
          case "playbackRate": return { type: "playbackRate", rate: action.rate };
          case "range": return { type: "range", from: Math.min(action.from, action.to), to: Math.max(action.from, action.to) };
          case "clearRange": return { type: "clearRange" };
        }
      })();
      if (!resolved) return;
      ctx.setSelf({ seq: (ctx.get(commands)?.seq ?? 0) + 1, command: resolved });
    },
  ));

  return {
    doc, model, rows, view, zoom, window, visibleClips, visibleTransitions, octave, items, drawnTransitions, ruler: ticks, selection,
    hover: state<string | null>(null),
    playhead, playState, playbackRate, range,
    shown: state<Shown | null>(null),
    readiness: state<TimelineReadiness | null>(null),
    commands,
  };
}
