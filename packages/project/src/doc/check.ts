import { Effect, Schema } from "effect";
import { FilmDoc, type ClipDoc, type TrackDoc, type WordDoc } from "./film-doc.ts";
import { docError, schemaProblems, type DocProblem } from "./issues.ts";

// What film.json must hold to together beyond its shape: ids that exist and don't repeat, clips
// that don't overlap, transitions between neighbours, times that add up. This runs on the
// document alone (no bundles), so an editor can check an edit before anything renders; the props
// themselves are checked by their scenes' schemas when the film is assembled.

const EPSILON = 1e-6;

const isAudioClip = (clip: ClipDoc) => clip.kind === "audio";

function checkTrack(track: TrackDoc, at: string, scenes: ReadonlySet<string>, assets: ReadonlySet<string>, out: Array<DocProblem>): void {
  let previous: ClipDoc | null = null;
  track.clips.forEach((clip, i) => {
    const path = `${at}.clips[${i}]`;
    if (clip.end !== clip.start + clip.duration) out.push({ path: `${path}.end`, message: `must be start + duration (${clip.start + clip.duration}), not ${clip.end}` });
    if (previous && clip.start < previous.end - EPSILON) out.push({ path: `${path}.start`, message: `clip "${clip.id}" starts at ${clip.start}, before "${previous.id}" ends (${previous.end}); clips on one track can't overlap` });
    if (track.kind === "audio" && !isAudioClip(clip)) out.push({ path: `${path}.kind`, message: `track "${track.id}" plays audio; a ${clip.kind} clip goes on a visual track` });
    if (track.kind === "visual" && isAudioClip(clip)) out.push({ path: `${path}.kind`, message: `track "${track.id}" is visual; an audio clip goes on an audio track` });
    if (clip.kind === "scene" && !scenes.has(clip.scene)) out.push({ path: `${path}.scene`, message: `there is no scene "${clip.scene}" in scenes` });
    if (clip.kind !== "scene" && !assets.has(`${clip.kind}:${clip.asset}`)) out.push({ path: `${path}.asset`, message: `there is no ${clip.kind} asset named "${clip.asset}" in assets` });
    if ((clip.kind === "video" || clip.kind === "audio") && !(clip.out > clip.in)) out.push({ path: `${path}.out`, message: `must be after in (${clip.in} s)` });
    if (clip.kind === "audio" && clip.voice !== undefined) checkWords(clip.voice.words, clip.duration, `${path}.voice.words`, out);
    if (clip.kind === "scene" && (typeof clip.props !== "object" || clip.props === null || Array.isArray(clip.props))) out.push({ path: `${path}.props`, message: "must be an object" });
    previous = clip;
  });
  const index = new Map(track.clips.map((c, i) => [c.id, i]));
  const arriving = new Set<string>();
  track.transitions.forEach((t, i) => {
    const path = `${at}.transitions[${i}]`;
    if (track.kind === "audio") out.push({ path, message: `track "${track.id}" plays audio; join audio clips with fadeIn and fadeOut instead` });
    const from = index.get(t.from), to = index.get(t.to);
    if (from === undefined) { out.push({ path: `${path}.from`, message: `there is no clip "${t.from}" on track "${track.id}"` }); return; }
    if (to === undefined) { out.push({ path: `${path}.to`, message: `there is no clip "${t.to}" on track "${track.id}"` }); return; }
    if (to !== from + 1) { out.push({ path, message: `joins "${t.from}" and "${t.to}", which aren't next to each other on the track` }); return; }
    if (arriving.has(t.to)) out.push({ path: `${path}.to`, message: `a second transition into "${t.to}"` });
    arriving.add(t.to);
    const a = track.clips[from], b = track.clips[to];
    if (!a || !b) return;
    if (Math.abs(b.start - a.end) > EPSILON) out.push({ path, message: `"${b.id}" must start where "${a.id}" ends (${a.end}) to transition from it, not at ${b.start}` });
    if (t.start !== b.start) out.push({ path: `${path}.start`, message: `must be where "${b.id}" starts (${b.start}), not ${t.start}` });
    if (t.end !== t.start + t.frames) out.push({ path: `${path}.end`, message: `must be start + frames (${t.start + t.frames}), not ${t.end}` });
    if (t.frames > b.duration + EPSILON) out.push({ path: `${path}.frames`, message: `lasts ${t.frames} frames, longer than "${b.id}" (${b.duration})` });
  });
}

/** Narration's words: each ends after it starts, inside the clip, and they come in order. */
function checkWords(words: ReadonlyArray<WordDoc>, duration: number, at: string, out: Array<DocProblem>): void {
  let previous = 0;
  words.forEach((word, i) => {
    if (word.end < word.start) out.push({ path: `${at}[${i}].end`, message: `"${word.text}" ends at ${word.end}, before it starts (${word.start})` });
    if (word.end > duration + EPSILON) out.push({ path: `${at}[${i}].end`, message: `"${word.text}" ends at ${word.end}, after the clip (${duration} frames)` });
    if (word.start < previous - EPSILON) out.push({ path: `${at}[${i}].start`, message: `"${word.text}" starts at ${word.start}, before the word before it (${previous}); words come in order` });
    previous = Math.max(previous, word.start);
  });
}

/** Every problem with how the document holds together (none: it does). */
export function filmDocProblems(doc: FilmDoc): ReadonlyArray<DocProblem> {
  const out: Array<DocProblem> = [];
  /** Reports each item whose key an earlier item already has. */
  const duplicates = <T>(items: ReadonlyArray<T>, key: (item: T) => string, report: (item: T, i: number) => DocProblem) => {
    const seen = new Set<string>();
    items.forEach((item, i) => {
      if (seen.has(key(item))) out.push(report(item, i));
      seen.add(key(item));
    });
  };
  duplicates(doc.scenes, (s) => s.id, (s, i) => ({ path: `scenes[${i}].id`, message: `two scenes are called "${s.id}"` }));
  duplicates(doc.assets, (a) => `${a.kind}:${a.name}`, (a, i) => ({ path: `assets[${i}].name`, message: `two ${a.kind} assets are called "${a.name}"` }));
  duplicates(doc.tracks, (t) => t.id, (t, i) => ({ path: `tracks[${i}].id`, message: `two tracks are called "${t.id}"` }));
  const clips = doc.tracks.flatMap((t, ti) => t.clips.map((c, ci) => ({ id: c.id, path: `tracks[${ti}].clips[${ci}].id` })));
  duplicates(clips, (c) => c.id, (c) => ({ path: c.path, message: `two clips are called "${c.id}"` }));

  const scenes = new Set(doc.scenes.map((s) => s.id));
  const assets = new Set(doc.assets.map((a) => `${a.kind}:${a.name}`));
  doc.scenes.forEach((s, i) => s.assets.forEach((a, j) => {
    if (!assets.has(`${a.kind}:${a.name}`)) out.push({ path: `scenes[${i}].assets[${j}]`, message: `there is no ${a.kind} asset named "${a.name}" in assets` });
  }));
  doc.tracks.forEach((track, i) => checkTrack(track, `tracks[${i}]`, scenes, assets, out));

  if (doc.kit !== null && !doc.scenes.some((s) => s.kit)) out.push({ path: "kit", message: "no scene declares a kit, so the film's kit must be null" });
  if ((doc.kit === null) !== (doc.kitSchema === null)) out.push({ path: "kitSchema", message: "the kit and its schema come together: both null, or neither" });
  const last = Math.max(0, ...doc.tracks.flatMap((t) => t.clips.map((c) => c.end)));
  if (last === 0) out.push({ path: "tracks", message: "a film needs at least one clip" });
  const length = Math.ceil(last + doc.film.tail - EPSILON);
  if (last > 0 && doc.film.length !== length) out.push({ path: "film.length", message: `must be the last clip's end plus the tail, rounded up (${length}), not ${doc.film.length}` });
  return out;
}

const decode = Schema.decodeUnknownEffect(FilmDoc);

/** Unknown JSON as a film.json this version reads, checked to hold together. */
export const decodeFilmDoc = Effect.fn("decodeFilmDoc")(function* (json: unknown) {
  const doc = yield* decode(json, { errors: "all" }).pipe(Effect.mapError((e) => docError("film.json isn't a version 1 film", schemaProblems(e))));
  const problems = filmDocProblems(doc);
  if (problems.length > 0) return yield* docError("film.json doesn't hold together", problems);
  return doc;
});

/** film.json's text as a checked document. */
export const parseFilmDoc = Effect.fn("parseFilmDoc")(function* (text: string) {
  const json = yield* Effect.try({ try: (): unknown => JSON.parse(text), catch: (e) => docError("film.json isn't JSON", [{ path: "", message: e instanceof Error ? e.message : String(e) }]) });
  return yield* decodeFilmDoc(json);
});
