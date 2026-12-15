import type { ClipPlan, FilmPlan } from "@tongue-core/film";
import { Effect, Schema } from "effect";
import { InvalidRequest } from "../errors.ts";
import type { AudioProcessor } from "./AudioProcessor.ts";

// Sound processing in a render: which part of the soundtrack goes through which processor. A rule
// either selects some of the film's audio clips (a track, clips by id, the narration), which are
// mixed into a stem of their own, processed, and added back before the soundtrack's limiter; or it
// processes the whole mix ("master"). Everything else sounds as it always has.
//
//   renderVideo(film, { sound: [
//     Sound.track("voiceover", enhance),          // the voiceover track, enhanced
//     Sound.track("voiceover", level),            // then levelled: same selection, in order
//     Sound.master(loudness),                     // then the whole mix
//   ] })
//
// A clip goes into one stem: rules whose selections overlap without being the same are refused.

/** Which audio clips a stem rule takes. Data, so it can come from flags, JSON or a stored job:
 *  decode it with this schema. */
export const AudioSelection = Schema.Union([
  /** Every clip on an audio track, by the track's id (`<Track id="voiceover">`). */
  Schema.Struct({ track: Schema.String }),
  /** Audio clips by id. */
  Schema.Struct({ clips: Schema.Array(Schema.String) }),
  /** Every narration clip (an audio clip with a voiceover's words). */
  Schema.Struct({ voice: Schema.Literal(true) }),
]);
export type AudioSelection = typeof AudioSelection.Type;

export type SoundRule =
  | { readonly _tag: "Stem"; readonly selection: AudioSelection; readonly processor: AudioProcessor }
  | { readonly _tag: "Master"; readonly processor: AudioProcessor };

/** The clips `selection` takes, mixed into a stem, through `processor`. */
export const stem = (selection: AudioSelection, processor: AudioProcessor): SoundRule => ({ _tag: "Stem", selection, processor });

/** An audio track, by id, through `processor`. */
export const track = (id: string, processor: AudioProcessor): SoundRule => stem({ track: id }, processor);

/** The whole mix (after the stems are processed and added back, before the limiter) through
 *  `processor`. */
export const master = (processor: AudioProcessor): SoundRule => ({ _tag: "Master", processor });

/** A stem to make: its clips, and the processors it goes through, in order. */
export interface StemPlan {
  readonly name: string;
  readonly clips: ReadonlyArray<ClipPlan>;
  readonly processors: ReadonlyArray<AudioProcessor>;
}

/** What sound processing a render does: the stems, and the processors the whole mix goes through. */
export interface SoundPlan {
  readonly stems: ReadonlyArray<StemPlan>;
  readonly master: ReadonlyArray<AudioProcessor>;
}

export const none: SoundPlan = { stems: [], master: [] };

/** Whether a plan does any processing at all. */
export const processes = (plan: SoundPlan): boolean => plan.stems.length > 0 || plan.master.length > 0;

const quoted = (ids: ReadonlyArray<string>): string => ids.map((id) => `"${id}"`).join(", ");
const listed = (ids: ReadonlyArray<string>): string => (ids.length > 0 ? ids.join(", ") : "none");

/** The rules against a film: each stem rule's clips found (an id the film doesn't have, or a
 *  visual track, is an InvalidRequest naming what it does have), rules with the same clips joined
 *  into one stem in order, and overlapping ones refused. A selection that takes no clips (an empty
 *  track, a film without narration) makes no stem. */
export const plan = Effect.fn("Sound.plan")(function* (film: FilmPlan, rules: ReadonlyArray<SoundRule>) {
  const audioTracks = film.tracks.filter((t) => t.kind === "audio");
  const audioClips = audioTracks.flatMap((t) => t.clips).filter((c) => c.source.kind === "audio");
  const stems: Array<{ readonly name: string; readonly rule: number; readonly clips: ReadonlyArray<ClipPlan>; readonly processors: Array<AudioProcessor> }> = [];
  const master: Array<AudioProcessor> = [];
  for (const [index, rule] of rules.entries()) {
    const n = index + 1;
    if (rule._tag === "Master") {
      master.push(rule.processor);
      continue;
    }
    const { selection } = rule;
    let name: string;
    let clips: ReadonlyArray<ClipPlan>;
    if ("track" in selection) {
      const found = film.tracks.find((t) => t.id === selection.track);
      if (!found) return yield* new InvalidRequest({ message: `Sound rule ${n} selects the track "${selection.track}", which the film doesn't have (its audio tracks: ${listed(audioTracks.map((t) => t.id))}).` });
      if (found.kind !== "audio") return yield* new InvalidRequest({ message: `Sound rule ${n} selects the track "${selection.track}", which is a visual track; sound rules select audio tracks (${listed(audioTracks.map((t) => t.id))}).` });
      name = `track ${found.id}`;
      clips = found.clips.filter((c) => c.source.kind === "audio");
    } else if ("clips" in selection) {
      const unknown = selection.clips.filter((id) => !audioClips.some((c) => c.id === id));
      if (unknown.length > 0) return yield* new InvalidRequest({ message: `Sound rule ${n} selects ${quoted(unknown)}, which ${unknown.length === 1 ? "isn't an audio clip" : "aren't audio clips"} of the film (its audio clips: ${listed(audioClips.map((c) => c.id))}).` });
      name = `clips ${selection.clips.join(", ")}`;
      clips = audioClips.filter((c) => selection.clips.includes(c.id));
    } else {
      name = "narration";
      clips = audioClips.filter((c) => c.source.kind === "audio" && c.source.voice !== null);
    }
    if (clips.length === 0) continue;
    const ids = new Set(clips.map((c) => c.id));
    const same = stems.find((s) => s.clips.length === ids.size && s.clips.every((c) => ids.has(c.id)));
    if (same) {
      same.processors.push(rule.processor);
      continue;
    }
    const overlapping = stems.find((s) => s.clips.some((c) => ids.has(c.id)));
    if (overlapping) {
      const shared = overlapping.clips.filter((c) => ids.has(c.id)).map((c) => c.id);
      return yield* new InvalidRequest({ message: `Sound rule ${n} (${name}) takes ${quoted(shared)}, which rule ${overlapping.rule} (${overlapping.name}) already takes; a clip goes into one stem. To put the same clips through two processors, give both rules the same selection: they run in order.` });
    }
    stems.push({ name, rule: n, clips, processors: [rule.processor] });
  }
  const out: SoundPlan = { stems: stems.map((s) => ({ name: s.name, clips: s.clips, processors: s.processors })), master };
  return out;
});
