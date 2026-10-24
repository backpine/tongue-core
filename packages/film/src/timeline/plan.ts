import { declaredAssets, uniqueAssets, type Asset } from "../assets.ts";
import { COLOR_FORMS, readColor } from "../color.ts";
import { expand, isNode, type ClipNode, type ClipSource, type FilmNode, type Node, type TrackNode, type TransitionNode } from "../markup/node.ts";
import { frameOf } from "../time/at.ts";
import type { ClipPlan, FilmPlan, MediaInfo, PlannedSource, TrackKind, TrackPlan, TransitionPlan } from "./types.ts";

// Planning: reads a film's markup (`<Film>` with its tracks, clips and transitions), checks it, and
// works out the timeline. Everything an agent can get wrong in a timeline fails here, with a
// message that says what to change, before a single frame is drawn.

export class FilmError extends Error {
  override readonly name = "FilmError";
}

export interface PlanOptions {
  /** Media lengths, for clips that play a file to its end. */
  readonly media?: MediaInfo;
  /** What the film's modules declared, from collectAssets (default: every asset in this process).
   *  A <Film assets> list replaces it. */
  readonly assets?: ReadonlyArray<Asset>;
}

const EPSILON = 1e-6;
const nodesOf = (children: FilmNode["children"]): ReadonlyArray<Node> =>
  expand(children).flatMap((n): ReadonlyArray<Node> => {
    if (typeof n !== "string") return [n];
    if (n.trim().length > 0) throw new FilmError(`Text ("${n.trim().slice(0, 30)}") can't sit directly in the timeline; put it in a scene or an inline clip.`);
    return [];
  });

function root(value: unknown): FilmNode {
  const first = isNode(value) ? nodesOf([value])[0] : undefined;
  if (!first || first.kind !== "film") throw new FilmError("A film module's default export must be <Film>…</Film>.");
  if (!(Number.isInteger(first.width) && first.width > 0 && Number.isInteger(first.height) && first.height > 0)) throw new FilmError(`The film's size must be whole pixels above 0, not ${first.width}×${first.height}.`);
  if (!(first.fps > 0 && Number.isFinite(first.fps))) throw new FilmError(`The film's fps must be above 0, not ${first.fps}.`);
  if (!(first.tail >= 0)) throw new FilmError(`The film's tail must be 0 or more frames, not ${first.tail}.`);
  return first;
}

const kindOfSource = (clip: ClipNode): TrackKind => (clip.source.kind === "audio" || clip.source.kind === "voice" ? "audio" : "visual");
const describeSource = (clip: ClipNode): string => {
  const s = clip.source;
  switch (s.kind) {
    case "scene": return `scene "${s.scene.name}"`;
    case "inline": return "inline markup";
    case "video": case "image": case "audio": return `${s.kind} "${s.asset.name}"`;
    case "voice": return `the voiceover`;
  }
};

/** What a clip plays, with props checked and media trimmed; and its natural length in frames, if it has one. */
function sourceOf(clip: ClipNode, id: string, kit: unknown, fps: number, options: PlanOptions): { readonly source: PlannedSource; readonly natural: number | null } {
  const s = clip.source;
  switch (s.kind) {
    case "scene": {
      try {
        const instance = s.scene.instantiate(s.props, kit);
        return { source: { kind: "scene", name: s.scene.name, keys: s.scene.keys, instance }, natural: instance.duration };
      } catch (e) {
        throw new FilmError(`Clip "${id}": ${e instanceof Error ? e.message : String(e)}`, { cause: e });
      }
    }
    case "inline":
      return { source: { kind: "inline", children: s.children }, natural: null };
    case "image":
      return { source: { kind: "image", asset: s.asset, fit: s.fit }, natural: null };
    case "voice": {
      const v = s.voice;
      return { source: { kind: "audio", asset: v.audio, in: v.from, out: v.to, speed: 1, gain: s.gain, fadeIn: s.fadeIn, fadeOut: s.fadeOut, voice: true }, natural: v.frames };
    }
    case "video":
    case "audio": {
      if (!(s.speed > 0 && Number.isFinite(s.speed))) throw new FilmError(`Clip "${id}" has speed ${s.speed}; it must be above 0 (use reverse for backwards).`);
      if (!(s.in >= 0)) throw new FilmError(`Clip "${id}" starts at ${s.in} s into ${s.asset.name}; it must be 0 or more.`);
      const fileLength = options.media?.duration(s.asset) ?? null;
      const out = s.out ?? fileLength;
      if (out !== null && !(out > s.in)) throw new FilmError(`Clip "${id}" ends at ${out} s, before it starts (${s.in} s).`);
      if (out !== null && fileLength !== null && out > fileLength + EPSILON) throw new FilmError(`Clip "${id}" ends at ${out} s, but ${s.asset.name} is only ${fileLength.toFixed(2)} s long.`);
      const freeze = s.kind === "video" && s.freeze;
      const natural = out === null || freeze ? null : ((out - s.in) / s.speed) * fps;
      // Without an `out`, the clip's length decides how much of the file plays.
      const resolvedOut = out ?? Number.NaN;
      const source: PlannedSource = s.kind === "video"
        ? { kind: "video", asset: s.asset, in: s.in, out: resolvedOut, speed: s.speed, reverse: s.reverse, freeze: s.freeze, fit: s.fit }
        : { kind: "audio", asset: s.asset, in: s.in, out: resolvedOut, speed: s.speed, gain: s.gain, fadeIn: s.fadeIn, fadeOut: s.fadeOut, voice: false };
      return { source, natural };
    }
  }
}

/** Fills in a media clip's `out` from its planned length when the file's length wasn't known. */
function withLength(source: PlannedSource, length: number, fps: number): PlannedSource {
  if ((source.kind === "video" || source.kind === "audio") && Number.isNaN(source.out)) return { ...source, out: source.in + (length / fps) * source.speed };
  return source;
}

interface Pending {
  readonly node: TransitionNode;
  readonly after: ClipPlan;
}

function planTrack(track: TrackNode, id: string, index: number, film: FilmNode, ids: Set<string>, options: PlanOptions, warnings: Array<string>): TrackPlan {
  const clips: Array<ClipPlan> = [];
  const transitions: Array<TransitionPlan> = [];
  let kind: TrackKind | null = null;
  let pending: Pending | null = null;
  let cursor = 0;
  for (const n of nodesOf(track.children)) {
    if (n.kind === "transition") {
      const previous = clips[clips.length - 1];
      if (!previous) throw new FilmError(`A transition on track "${id}" comes before any clip; it must sit between two clips.`);
      if (pending) throw new FilmError(`Two transitions in a row on track "${id}" (after clip "${previous.id}").`);
      if (kind === "audio") throw new FilmError(`Track "${id}" plays audio; join audio clips with fadeIn/fadeOut instead of a transition.`);
      if (!(n.frames > 0)) throw new FilmError(`A ${n.style} transition on track "${id}" lasts ${n.frames} frames; it must be more than 0.`);
      pending = { node: n, after: previous };
      continue;
    }
    if (n.kind !== "clip") throw new FilmError(`Track "${id}" can only hold <Clip> and transitions, not <${n.kind}>.`);
    const clipId = n.id ?? `${id}-${clips.length + 1}`;
    if (ids.has(clipId)) throw new FilmError(`Two clips are called "${clipId}"; clip ids must be unique.`);
    ids.add(clipId);
    const clipKind = kindOfSource(n);
    if (kind && clipKind !== kind) throw new FilmError(`Track "${id}" mixes ${kind} and ${clipKind} clips (${describeSource(n)}); put them on separate tracks.`);
    kind = clipKind;

    const start = n.from === null ? cursor : frameOf(n.from);
    if (!(start >= 0)) throw new FilmError(`Clip "${clipId}" starts at frame ${start}; it must be 0 or later.`);
    const previous = clips[clips.length - 1];
    if (previous && start < previous.end - EPSILON) {
      throw new FilmError(`Clip "${clipId}" starts at frame ${start.toFixed(1)}, before "${previous.id}" ends (${previous.end.toFixed(1)}); clips on one track can't overlap. Use another track, or a transition.`);
    }
    if (pending && Math.abs(start - pending.after.end) > EPSILON) {
      throw new FilmError(`The transition before clip "${clipId}" needs it to start right where "${pending.after.id}" ends (frame ${pending.after.end.toFixed(1)}), not at ${start.toFixed(1)}.`);
    }

    const { source, natural } = sourceOf(n, clipId, film.kit, film.fps, options);
    if (n.duration !== null && n.until !== null) throw new FilmError(`Clip "${clipId}" has both duration and until; give one.`);
    const length = n.duration ?? (n.until !== null ? frameOf(n.until) - start : natural);
    if (length === null) {
      const hint = source.kind === "video" || source.kind === "audio"
        ? `give it \`out\` (seconds into the file), \`duration\` (frames) or \`until\``
        : `give it \`duration\` (frames) or \`until\``;
      throw new FilmError(`Clip "${clipId}" (${describeSource(n)}) has no length of its own: ${hint}.`);
    }
    if (!(length > 0 && Number.isFinite(length))) throw new FilmError(`Clip "${clipId}" is ${length} frames long; it must be more than 0.`);
    if (!(n.opacity >= 0 && n.opacity <= 1)) throw new FilmError(`Clip "${clipId}" has opacity ${n.opacity}; it must be from 0 to 1.`);
    const clip: ClipPlan = { id: clipId, track: id, start, end: start + length, opacity: n.opacity, source: withLength(source, length, film.fps) };

    if (pending) {
      const t = pending.node;
      if (t.frames > length + EPSILON) throw new FilmError(`The ${t.style} transition into "${clipId}" lasts ${t.frames} frames, longer than the clip (${length.toFixed(1)}).`);
      const a = pending.after.source, b = clip.source;
      let sharedKeys: ReadonlyArray<string> | null = null;
      if (t.style === "morph") {
        if (a.kind === "scene" && b.kind === "scene" && a.keys.length > 0 && b.keys.length > 0) {
          sharedKeys = a.keys.filter((k) => b.keys.includes(k));
          if (sharedKeys.length === 0) warnings.push(`The morph from "${pending.after.id}" to "${clipId}" has no shared keys (${a.keys.join(", ")} / ${b.keys.join(", ")}); it will crossfade.`);
        } else if ((a.kind !== "scene" && a.kind !== "inline") || (b.kind !== "scene" && b.kind !== "inline")) {
          warnings.push(`The morph from "${pending.after.id}" to "${clipId}" joins media without keyed elements; it will crossfade.`);
        }
      }
      transitions.push({ style: t.style, frames: t.frames, ease: t.ease, others: t.others, direction: t.direction, from: pending.after.id, to: clipId, start, end: start + t.frames, sharedKeys });
      pending = null;
    }
    clips.push(clip);
    cursor = clip.end;
  }
  if (pending) throw new FilmError(`Track "${id}" ends with a transition after "${pending.after.id}"; a transition must sit between two clips.`);
  if (clips.length === 0) warnings.push(`Track "${id}" is empty.`);
  return { id, index, kind: kind ?? "visual", clips, transitions };
}

const sourceAsset = (s: ClipSource): Asset | null =>
  s.kind === "video" || s.kind === "image" || s.kind === "audio" ? s.asset : s.kind === "voice" ? s.voice.audio : null;

function assetsOf(film: FilmNode, declared: ReadonlyArray<Asset> | undefined): ReadonlyArray<Asset> {
  const out: Array<Asset> = [...(film.assets ?? declared ?? declaredAssets())];
  for (const track of nodesOf(film.children)) {
    if (track.kind !== "track") continue;
    for (const clip of nodesOf(track.children)) {
      const asset = clip.kind === "clip" ? sourceAsset(clip.source) : null;
      if (asset) out.push(asset);
    }
  }
  try {
    return uniqueAssets(out);
  } catch (e) {
    throw new FilmError(e instanceof Error ? e.message : String(e));
  }
}

/** The assets a film loads, read without planning it: a host imports them first, because planning
 *  needs the media's lengths. `declared` is what its modules declared (collectAssets). Throws
 *  FilmError when `value` is not a film. */
export function filmAssets(value: unknown, declared?: ReadonlyArray<Asset>): ReadonlyArray<Asset> {
  return assetsOf(root(value), declared);
}

/** Checks a film and works out its timeline. Throws FilmError with what to fix. */
export function planFilm(value: unknown, options: PlanOptions = {}): FilmPlan {
  const film = root(value);
  const background = readColor(film.background);
  if (!background) throw new FilmError(`The film's background "${film.background}" is not a color (${COLOR_FORMS}).`);
  const ids = new Set<string>();
  const trackIds = new Set<string>();
  const warnings: Array<string> = [];
  const tracks = nodesOf(film.children).map((n, index) => {
    if (n.kind !== "track") throw new FilmError(`<Film> can only hold <Track>s, not <${n.kind}>.`);
    const id = n.id ?? `track-${index + 1}`;
    if (trackIds.has(id)) throw new FilmError(`Two tracks are called "${id}"; track ids must be unique.`);
    trackIds.add(id);
    return planTrack(n, id, index, film, ids, options, warnings);
  });
  if (tracks.length === 0) throw new FilmError("A film needs at least one <Track>.");
  const last = Math.max(0, ...tracks.flatMap((t) => t.clips.map((c) => c.end)));
  if (last === 0) throw new FilmError("A film needs at least one clip.");
  return {
    width: film.width,
    height: film.height,
    fps: film.fps,
    background,
    kit: film.kit,
    length: Math.ceil(last + film.tail - EPSILON),
    tracks,
    assets: assetsOf(film, options.assets),
    warnings,
  };
}
