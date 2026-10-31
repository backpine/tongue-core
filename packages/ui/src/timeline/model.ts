import type { Json } from "@tongue-core/film";
import type { ClipDoc, FilmDoc, TrackDoc, TransitionDoc } from "@tongue-core/project/doc";

// A film.json, laid out for a timeline: rows in the order a timeline shows them (the top visual
// track first, then the audio tracks), each clip and transition with its frames, and indexes built
// once per document: the clip at a frame on a row, the edges playback can jump between. Pure and
// immutable; a new film.json makes a new model.

export interface TimelineClip {
  readonly id: string;
  readonly row: string;
  readonly kind: ClipDoc["kind"];
  /** What it shows: the scene's id, or the media file's name. */
  readonly label: string;
  /** For scene clips, a line from its props worth showing (a title, a headline). */
  readonly detail: string | null;
  /** Film frames [start, end). */
  readonly start: number;
  readonly end: number;
  readonly doc: ClipDoc;
}

export interface TimelineTransition {
  readonly row: string;
  readonly style: TransitionDoc["style"];
  /** Everything film.json says about it: a dissolve's noise and edge, a wipe's direction. */
  readonly doc: TransitionDoc;
  readonly from: string;
  readonly to: string;
  /** Film frames [start, end). */
  readonly start: number;
  readonly end: number;
}

export interface TimelineRow {
  readonly id: string;
  readonly kind: TrackDoc["kind"];
  /** Clips by start. */
  readonly clips: ReadonlyArray<TimelineClip>;
  readonly transitions: ReadonlyArray<TimelineTransition>;
}

export interface TimelineModel {
  readonly doc: FilmDoc;
  readonly fps: number;
  /** Frames. */
  readonly length: number;
  readonly width: number;
  readonly height: number;
  /** Top to bottom, as a timeline shows them. */
  readonly rows: ReadonlyArray<TimelineRow>;
  readonly clips: ReadonlyMap<string, TimelineClip>;
  /** Every clip and transition boundary, sorted, from 0 to the end: where "next edit" jumps. */
  readonly edges: ReadonlyArray<number>;
}

/** A short string from a clip's props worth showing on it: the first of these that is a string. */
const DETAIL_KEYS = ["title", "headline", "line", "label", "kicker", "quote", "text", "name"];

const isObject = (v: Json): v is { readonly [key: string]: Json } => typeof v === "object" && v !== null && !Array.isArray(v);

function detailOf(clip: ClipDoc): string | null {
  if (clip.kind !== "scene") return null;
  const props = clip.props;
  if (!isObject(props)) return null;
  for (const key of DETAIL_KEYS) {
    const value = props[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

const labelOf = (clip: ClipDoc): string => (clip.kind === "scene" ? clip.scene : clip.asset);

export function timelineModel(doc: FilmDoc): TimelineModel {
  const visual = doc.tracks.filter((t) => t.kind === "visual").reverse();
  const audio = doc.tracks.filter((t) => t.kind === "audio");
  const clips = new Map<string, TimelineClip>();
  const edges = new Set<number>([0, doc.film.length]);
  const rows = [...visual, ...audio].map((track): TimelineRow => {
    const rowClips = track.clips.map((c): TimelineClip => {
      const clip: TimelineClip = { id: c.id, row: track.id, kind: c.kind, label: labelOf(c), detail: detailOf(c), start: c.start, end: c.end, doc: c };
      clips.set(c.id, clip);
      edges.add(c.start);
      edges.add(c.end);
      return clip;
    }).sort((a, b) => a.start - b.start);
    const transitions = track.transitions.map((t): TimelineTransition => {
      edges.add(t.start);
      edges.add(t.end);
      return { row: track.id, style: t.style, doc: t, from: t.from, to: t.to, start: t.start, end: t.end };
    });
    return { id: track.id, kind: track.kind, clips: rowClips, transitions };
  });
  return {
    doc, fps: doc.film.fps, length: doc.film.length, width: doc.film.width, height: doc.film.height,
    rows, clips, edges: [...edges].filter((e) => e >= 0 && e <= doc.film.length).sort((a, b) => a - b),
  };
}

/** The index of the first clip on a row whose end is past `frame` (clips on a row don't overlap,
 *  except through a transition, so ends grow with starts). */
function firstEndingAfter(clips: ReadonlyArray<TimelineClip>, frame: number): number {
  let lo = 0, hi = clips.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((clips[mid]?.end ?? 0) > frame) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** The clip on a row at a frame (the incoming one during a transition), or null. */
export function clipAt(row: TimelineRow, frame: number): TimelineClip | null {
  let found: TimelineClip | null = null;
  for (let i = firstEndingAfter(row.clips, frame); i < row.clips.length; i++) {
    const clip = row.clips[i];
    if (!clip || clip.start > frame) break;
    found = clip;
  }
  return found;
}

/** The clips on a row that show anywhere in frames [from, to). */
export function clipsIn(row: TimelineRow, from: number, to: number): ReadonlyArray<TimelineClip> {
  const out: Array<TimelineClip> = [];
  for (let i = firstEndingAfter(row.clips, from); i < row.clips.length; i++) {
    const clip = row.clips[i];
    if (!clip || clip.start >= to) break;
    out.push(clip);
  }
  return out;
}

/** The transitions on a row that show anywhere in frames [from, to). */
export const transitionsIn = (row: TimelineRow, from: number, to: number): ReadonlyArray<TimelineTransition> =>
  row.transitions.filter((t) => t.end > from && t.start < to);

/** The edge after `frame` (the film's end at most), and the one before it (0 at least). */
export function nextEdge(model: TimelineModel, frame: number): number {
  return model.edges.find((e) => e > frame) ?? model.length;
}

export function previousEdge(model: TimelineModel, frame: number): number {
  let best = 0;
  for (const e of model.edges) {
    if (e >= frame) break;
    best = e;
  }
  return best;
}
