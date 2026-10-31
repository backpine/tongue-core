import { declaredAssets, uniqueAssets, type Asset } from "../assets.ts";
import { COLOR_FORMS, isColor, readColor } from "../color.ts";
import { expand, isNode, originOf, type ClipNode, type ClipSource, type FilmNode, type Node, type TrackNode, type TransitionNode } from "../markup/node.ts";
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
  /** Ids that don't depend on where things are (what film.json needs): every track has an `id`; a
   *  clip without one takes its scene's or asset's name when no other clip would take the same;
   *  ids are lowercase letters, digits and hyphens. Without it, missing ids come from positions
   *  ("track-2", "main-3"). */
  readonly stableIds?: boolean;
}

const EPSILON = 1e-6;
const nodesOf = (children: FilmNode["children"]): ReadonlyArray<Node> =>
  expand(children).flatMap((n): ReadonlyArray<Node> => {
    if (typeof n !== "string") return [n];
    if (n.trim().length > 0) throw new FilmError(`Text ("${n.trim().slice(0, 30)}") can't sit directly in the timeline; put it in a scene or an inline clip.`);
    return [];
  });

/** The <Film> a film module exported, with its size, rate and tail checked: what planning starts
 *  from. Throws FilmError when `value` is not a film. */
export function filmRoot(value: unknown): FilmNode {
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

// ---------------------------------------------------------------- ids

/** What a stable id looks like: lowercase letters, digits and hyphens, starting with a letter. */
const STABLE_ID = /^[a-z][a-z0-9-]*$/;

/** The name a clip is known by without an id: its scene's, or its file's. */
function nameOfSource(clip: ClipNode): string | null {
  const s = clip.source;
  switch (s.kind) {
    case "scene": return s.scene.name;
    case "video": case "image": case "audio": return s.asset.name;
    case "voice": return s.voice.audio.name;
    case "inline": return null;
  }
}

/** Every clip's id when ids must be stable: its own, or the one name only it would take. */
function stableClipIds(tracks: ReadonlyArray<PlannedTrack>): ReadonlyMap<ClipNode, string> {
  const clips = tracks.flatMap((t) => t.children.flatMap((n) => (n.kind === "clip" ? [{ clip: n, track: t.id }] : [])));
  const explicit = new Set(clips.flatMap(({ clip }) => (clip.id === null ? [] : [clip.id])));
  const taking = new Map<string, number>();
  for (const { clip } of clips) {
    const name = clip.id === null ? nameOfSource(clip) : null;
    if (name !== null) taking.set(name, (taking.get(name) ?? 0) + 1);
  }
  const ids = new Map<ClipNode, string>();
  for (const { clip, track } of clips) {
    if (clip.id !== null) { ids.set(clip, clip.id); continue; }
    const name = nameOfSource(clip);
    if (name === null) throw new FilmError(`A clip of ${describeSource(clip)} on track "${track}" needs an id: it has no name to take.`);
    const count = taking.get(name) ?? 0;
    if (count > 1) throw new FilmError(`${count} clips play ${describeSource(clip)} without an id; give each one an id.`);
    if (explicit.has(name)) throw new FilmError(`A clip of ${describeSource(clip)} on track "${track}" needs an id: "${name}" is another clip's.`);
    ids.set(clip, name);
  }
  for (const id of ids.values()) {
    if (!STABLE_ID.test(id)) throw new FilmError(`The clip id "${id}" must be lowercase letters, digits and hyphens, starting with a letter.`);
  }
  return ids;
}

// ---------------------------------------------------------------- tracks

/** A track with its id settled and its children expanded (components run once). */
interface PlannedTrack {
  readonly id: string;
  readonly index: number;
  readonly children: ReadonlyArray<Node>;
}

interface Pending {
  readonly node: TransitionNode;
  readonly after: ClipPlan;
}

function planTrack(track: PlannedTrack, clipIdOf: (clip: ClipNode, position: number) => string, film: FilmNode, ids: Set<string>, options: PlanOptions, warnings: Array<string>): TrackPlan {
  const { id, index } = track;
  const clips: Array<ClipPlan> = [];
  const transitions: Array<TransitionPlan> = [];
  let kind: TrackKind | null = null;
  let pending: Pending | null = null;
  let cursor = 0;
  for (const n of track.children) {
    if (n.kind === "transition") {
      const previous = clips[clips.length - 1];
      if (!previous) throw new FilmError(`A transition on track "${id}" comes before any clip; it must sit between two clips.`);
      if (pending) throw new FilmError(`Two transitions in a row on track "${id}" (after clip "${previous.id}").`);
      if (kind === "audio") throw new FilmError(`Track "${id}" plays audio; join audio clips with fadeIn/fadeOut instead of a transition.`);
      if (!(n.frames > 0)) throw new FilmError(`A ${n.style} transition on track "${id}" lasts ${n.frames} frames; it must be more than 0.`);
      if (!(n.dissolve.size > 0)) throw new FilmError(`A dissolve on track "${id}" has size ${n.dissolve.size}; the pattern's size must be above 0 pixels.`);
      if (n.dissolve.edge !== null && !isColor(n.dissolve.edge)) throw new FilmError(`A dissolve on track "${id}" has edge "${n.dissolve.edge}"; it must be a color (${COLOR_FORMS}).`);
      pending = { node: n, after: previous };
      continue;
    }
    if (n.kind !== "clip") throw new FilmError(`Track "${id}" can only hold <Clip> and transitions, not <${n.kind}>.`);
    const clipId = clipIdOf(n, clips.length + 1);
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
    const clip: ClipPlan = { id: clipId, track: id, start, duration: length, end: start + length, opacity: n.opacity, blend: n.blend, source: withLength(source, length, film.fps), origin: originOf(n) };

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
      transitions.push({ style: t.style, frames: t.frames, ease: t.ease, others: t.others, direction: t.direction, dissolve: t.dissolve, from: pending.after.id, to: clipId, start, end: start + t.frames, sharedKeys, origin: originOf(t) });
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
  return assetsOf(filmRoot(value), declared);
}

function trackIdOf(track: TrackNode, index: number, stable: boolean): string {
  if (!stable) return track.id ?? `track-${index + 1}`;
  if (track.id === null) throw new FilmError(`Track ${index + 1} needs an id.`);
  if (!STABLE_ID.test(track.id)) throw new FilmError(`The track id "${track.id}" must be lowercase letters, digits and hyphens, starting with a letter.`);
  return track.id;
}

/** Checks a film and works out its timeline. Throws FilmError with what to fix. */
export function planFilm(value: unknown, options: PlanOptions = {}): FilmPlan {
  const film = filmRoot(value);
  const background = readColor(film.background);
  if (!background) throw new FilmError(`The film's background "${film.background}" is not a color (${COLOR_FORMS}).`);
  const stable = options.stableIds === true;
  const trackIds = new Set<string>();
  const planned = nodesOf(film.children).map((n, index): PlannedTrack => {
    if (n.kind !== "track") throw new FilmError(`<Film> can only hold <Track>s, not <${n.kind}>.`);
    const id = trackIdOf(n, index, stable);
    if (trackIds.has(id)) throw new FilmError(`Two tracks are called "${id}"; track ids must be unique.`);
    trackIds.add(id);
    return { id, index, children: nodesOf(n.children) };
  });
  if (planned.length === 0) throw new FilmError("A film needs at least one <Track>.");
  const stableIds = stable ? stableClipIds(planned) : null;
  const ids = new Set<string>();
  const warnings: Array<string> = [];
  const tracks = planned.map((track) => planTrack(track, (clip, position) => stableIds?.get(clip) ?? clip.id ?? `${track.id}-${position}`, film, ids, options, warnings));
  const last = Math.max(0, ...tracks.flatMap((t) => t.clips.map((c) => c.end)));
  if (last === 0) throw new FilmError("A film needs at least one clip.");
  return {
    width: film.width,
    height: film.height,
    fps: film.fps,
    background,
    kit: film.kit,
    length: Math.ceil(last + film.tail - EPSILON),
    tail: film.tail,
    tracks,
    assets: assetsOf(film, options.assets),
    warnings,
  };
}
