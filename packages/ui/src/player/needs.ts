import { importedFiles, PROXY_SEGMENT_SECONDS, videoProxyDir, videoProxyPath } from "@tongue-core/engine";
import { sourceSeconds } from "@tongue-core/film/model";
import { clipAssets, type ClipDoc, type FilmDoc } from "@tongue-core/project/doc";

// What each frame of a film needs loaded before it can be drawn exactly: the imported files of the
// assets of every clip on screen. A clip is on screen over [start, end), and past its end for as
// long as a transition out of it lasts (the outgoing clip is held under the incoming one). A video
// clip with a proxy needs only the proxy segment its frame is in, so its time on screen is split
// into stretches by segment; a long video loads as it plays, not all at once. Answers are per track
// by binary search, so an hour with a thousand clips costs microseconds.

/** A stretch of a clip's time on screen and the files it needs. */
export interface Span {
  readonly clip: string;
  /** Film frames [from, to). */
  readonly from: number;
  readonly to: number;
  readonly paths: ReadonlyArray<string>;
}

/** Frames [from, to). */
export interface Range {
  readonly from: number;
  readonly to: number;
}

/** One track's spans, sorted by start, with the running maximum of their ends (spans overlap
 *  through transitions, so ends don't grow with starts on their own). */
interface Lane {
  readonly spans: ReadonlyArray<Span>;
  readonly maxEnd: ReadonlyArray<number>;
}

function lane(spans: Array<Span>): Lane {
  spans.sort((a, b) => a.from - b.from);
  const maxEnd: Array<number> = [];
  let max = -Infinity;
  for (const s of spans) maxEnd.push((max = Math.max(max, s.to)));
  return { spans, maxEnd };
}

/** The first index whose running maximum end is past `frame`: no span before it reaches `frame`. */
function firstReaching(l: Lane, frame: number): number {
  let lo = 0, hi = l.spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((l.maxEnd[mid] ?? 0) > frame) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** A frame `seconds` into a video is in segment ⌊seconds / 4⌋; within a frame of a boundary it may
 *  be the one before (frames round down), so both are needed there. */
const MARGIN_SECONDS = 0.1;
function segmentsAt(seconds: number, count: number): ReadonlyArray<number> {
  const k = Math.min(count - 1, Math.max(0, Math.floor(seconds / PROXY_SEGMENT_SECONDS)));
  return k > 0 && seconds - k * PROXY_SEGMENT_SECONDS < MARGIN_SECONDS ? [k - 1, k] : [k];
}

/** A video clip's spans: one per run of frames that need the same proxy segments. */
function videoSpans(clip: Extract<ClipDoc, { readonly kind: "video" }>, to: number, base: ReadonlyArray<string>, segments: number, fps: number): Array<Span> {
  const out: Array<Span> = [];
  let runStart = clip.start, runKey = "", runPaths: ReadonlyArray<string> = [];
  for (let f = clip.start; f < to; f++) {
    const ks = segmentsAt(sourceSeconds({ kind: "video", in: clip.in, out: clip.out, speed: clip.speed, reverse: clip.reverse, freeze: clip.freeze }, f - clip.start, fps), segments);
    const key = ks.join(",");
    if (key === runKey) continue;
    if (f > runStart) out.push({ clip: clip.id, from: runStart, to: f, paths: runPaths });
    runStart = f;
    runKey = key;
    runPaths = [...base, ...ks.map((k) => videoProxyPath({ name: clip.asset }, k))];
  }
  if (to > runStart) out.push({ clip: clip.id, from: runStart, to, paths: runPaths });
  return out;
}

export class FilmNeeds {
  private constructor(
    /** Visual tracks: what frames need. */
    private readonly lanes: ReadonlyArray<Lane>,
    /** Every file the film loads: frames' and the soundtrack's. */
    readonly all: ReadonlyArray<string>,
    /** What the soundtrack needs. */
    readonly audio: ReadonlyArray<string>,
    readonly length: number,
    private readonly audioSegments: ReadonlyMap<string, number> = new Map(),
    private readonly audioClips: ReadonlyArray<Extract<ClipDoc, { readonly kind: "audio" }>> = [],
    private readonly fps = 30,
  ) {}

  /** A film's needs from its film.json, and the files its build has (which videos have proxies,
   *  and how many segments). */
  static of(doc: FilmDoc, files: ReadonlyArray<string> = [], options: { readonly demandVideo?: boolean } = {}): FilmNeeds {
    const assets = clipAssets(doc);
    // Proxy segments by video, from the build's files: video/<name>/proxy/<k>.mp4.
    const segmentsOf = new Map<string, number>();
    for (const path of files) {
      const name = /^video\/([^/]+)\/proxy\/\d+\.mp4$/.exec(path)?.[1];
      if (name !== undefined && path.startsWith(videoProxyDir({ name }))) segmentsOf.set(name, (segmentsOf.get(name) ?? 0) + 1);
    }
    /** Every segment of a video: what a scene that shows it may need at any moment. */
    const allSegments = (name: string) => Array.from({ length: segmentsOf.get(name) ?? 0 }, (_, k) => videoProxyPath({ name }, k));
    const lanes: Array<Lane> = [];
    const audio = new Set<string>();
    const audioSegments = new Map<string, number>();
    const audioClips: Array<Extract<ClipDoc, { readonly kind: "audio" }>> = [];
    for (const path of files) {
      const name = /^audio\/([^/]+)\/\d+\.wav$/.exec(path)?.[1];
      if (name !== undefined) audioSegments.set(name, (audioSegments.get(name) ?? 0) + 1);
    }
    for (const track of doc.tracks) {
      if (track.kind !== "visual") {
        for (const clip of track.clips) {
          if (clip.kind === "audio") audioClips.push(clip);
          for (const a of assets.get(clip.id) ?? []) if (a.kind === "audio") {
            const count = audioSegments.get(a.name) ?? 0;
            if (count > 0) { audio.add(`audio/${a.name}/info.json`); for (let k = 0; k < count; k++) audio.add(`audio/${a.name}/${String(k).padStart(5, "0")}.wav`); }
            else for (const path of importedFiles(a)) audio.add(path);
          }
        }
        continue;
      }
      const holds = new Map(track.transitions.map((t) => [t.from, t.frames]));
      const spans: Array<Span> = [];
      for (const clip of track.clips) {
        const refs = (assets.get(clip.id) ?? []).filter((a) => a.kind !== "audio");
        const base = [...new Set(refs.flatMap(importedFiles))];
        const to = clip.end + (holds.get(clip.id) ?? 0);
        const segments = clip.kind === "video" ? segmentsOf.get(clip.asset) ?? 0 : 0;
        if (clip.kind === "video" && segments > 0) spans.push(...videoSpans(clip, to, base, segments, doc.film.fps));
        else {
          const shown = clip.kind === "scene" && !options.demandVideo ? refs.filter((asset) => asset.kind === "video").flatMap((asset) => allSegments(asset.name)) : [];
          spans.push({ clip: clip.id, from: clip.start, to, paths: [...base, ...shown] });
        }
      }
      lanes.push(lane(spans));
    }
    const all = new Set([...lanes.flatMap((l) => l.spans.flatMap((s) => s.paths)), ...audio]);
    return new FilmNeeds(lanes, [...new Set([...all, ...[...segmentsOf.keys()].flatMap(allSegments)])].sort(), [...audio].sort(), doc.film.length, audioSegments, audioClips, doc.film.fps);
  }

  /** A film whose needs aren't known per clip: every frame needs every file. */
  static everything(paths: ReadonlyArray<string>, length: number): FilmNeeds {
    return new FilmNeeds([lane([{ clip: "film", from: 0, to: length, paths }])], [...paths].sort(), [], length);
  }

  audioPathsIn(from: number, to: number): ReadonlyArray<string> {
    if (this.audioSegments.size === 0) return this.audio;
    const paths = new Set<string>();
    for (const clip of this.audioClips) {
      if (clip.end <= from || clip.start >= to) continue;
      const count = this.audioSegments.get(clip.asset) ?? 0;
      if (count === 0) { paths.add(`audio/${clip.asset}.wav`); continue; }
      paths.add(`audio/${clip.asset}/info.json`);
      const first = Math.max(0, Math.floor((clip.in + Math.max(0, from - clip.start) / this.fps * clip.speed - 0.5 * clip.speed) / 4));
      const last = Math.min(count - 1, Math.floor((clip.in + Math.min(clip.duration, to - clip.start) / this.fps * clip.speed + 0.5 * clip.speed) / 4));
      for (let k = first; k <= last; k++) paths.add(`audio/${clip.asset}/${String(k).padStart(5, "0")}.wav`);
    }
    return [...paths];
  }

  /** The spans on screen at a frame, over every track. */
  spansAt(frame: number): ReadonlyArray<Span> {
    return this.spansIn(frame, frame + 1);
  }

  /** The spans on screen anywhere in [from, to). */
  spansIn(from: number, to: number): ReadonlyArray<Span> {
    const out: Array<Span> = [];
    for (const l of this.lanes) {
      for (let i = firstReaching(l, from); i < l.spans.length; i++) {
        const span = l.spans[i];
        if (!span || span.from >= to) break;
        if (span.to > from) out.push(span);
      }
    }
    return out;
  }

  /** The files a frame needs. */
  pathsAt(frame: number): ReadonlyArray<string> {
    return [...new Set(this.spansAt(frame).flatMap((s) => s.paths))];
  }

  /** The files anything in [from, to) needs. */
  pathsIn(from: number, to: number): ReadonlyArray<string> {
    return [...new Set(this.spansIn(from, to).flatMap((s) => s.paths))];
  }

  /** The stretches of the film whose frames can all be drawn, given which files are ready. */
  readyRanges(isReady: (path: string) => boolean): ReadonlyArray<Range> {
    const blocked: Array<Range> = [];
    for (const l of this.lanes) for (const span of l.spans) if (!span.paths.every(isReady)) blocked.push(span);
    blocked.sort((a, b) => a.from - b.from);
    const out: Array<Range> = [];
    let at = 0;
    for (const b of blocked) {
      if (b.from > at) out.push({ from: at, to: Math.min(b.from, this.length) });
      at = Math.max(at, b.to);
    }
    if (at < this.length) out.push({ from: at, to: this.length });
    return out;
  }

  /** The first time each file is needed, in frames: the order to fetch the rest of the film in. */
  firstNeeded(): ReadonlyMap<string, number> {
    const out = new Map<string, number>();
    for (const l of this.lanes) {
      for (const span of l.spans) for (const path of span.paths) if (!out.has(path) || (out.get(path) ?? 0) > span.from) out.set(path, span.from);
    }
    for (const path of this.audio) if (!out.has(path)) out.set(path, 0);
    return out;
  }
}
