import type { PcmAudio } from "@tongue-core/engine";
import type { ClipPlan, FilmPlan, Json } from "@tongue-core/film";
import { Effect } from "effect";
import { messageOf, ProcessorFailure } from "../errors.ts";

// A sound processor: something that takes part of a film's soundtrack and gives it back changed,
// in sync, as part of the render (voice enhancement, noise removal, levelling, an effect). The SDK
// defines the contract and runs it; what a processor does, and what it needs to do it (models,
// native tools, services), is its own. `make` builds one from an Effect and the services it needs;
// `fromPcm` builds one from a plain function of the samples.
//
//   import { AudioProcessor, Sound, renderVideo } from "@tongue-core/sdk"
//   const enhance = yield* AudioProcessor.make({ key: "enhance/v1", process: (stem) => … })
//   yield* renderVideo(film, { sound: [Sound.track("voiceover", enhance)] })

/** What a processor is given: a stem, the audio of some of the film's clips (or the whole mix),
 *  mixed on its own across the whole film. */
export interface Stem {
  /** What it is: "track voiceover", "clips a, b", "narration", or "master" (the whole mix). */
  readonly name: string;
  readonly plan: FilmPlan;
  /** The clips mixed into it: their timing, their media, a voice clip's words. */
  readonly clips: ReadonlyArray<ClipPlan>;
  /** Always 48000. */
  readonly sampleRate: number;
  /** Always 2. */
  readonly channels: number;
  /** Samples per channel: the whole film at 48 kHz, from its first frame. What comes back must
   *  have exactly as many, at the same rate and with as many channels: that is what keeps the
   *  sound in sync with the picture. A processor that delays its output (a model's lookahead) takes
   *  the delay out itself. */
  readonly samples: number;
  /** The stem as a 32-bit float WAV, for processors that read files (a native tool, ffmpeg). */
  readonly file: string;
  /** The stem decoded, for processors that work on samples. */
  readonly pcm: Effect.Effect<PcmAudio, ProcessorFailure>;
  /** A folder of the processor's own, removed when the render ends. */
  readonly workDir: string;
  /** Reports how far it has got, from 0 to 1 (renderVideoEvents passes it on). */
  readonly progress: (fraction: number) => Effect.Effect<void>;
}

/** What a processor gives back: samples, or a WAV it wrote (in `workDir`, say). Either is checked
 *  against the stem: same rate, same channels, same length, every sample a finite number. `report`
 *  is anything it wants to say about its work, kept in the render's result. */
export type Processed =
  | { readonly pcm: PcmAudio; readonly report?: Json }
  | { readonly file: string; readonly report?: Json };

export interface AudioProcessor {
  /** Names the processor, its version and its settings: "studio-sound/v3 podcast". With the input
   *  audio, it is what a result is cached by, so change it whenever the output would change. */
  readonly key: string;
  readonly process: (stem: Stem) => Effect.Effect<Processed, ProcessorFailure>;
}

/** A processor from an Effect. The services `process` needs are taken from where `make` runs
 *  (provide them there: a model, a native library, a client) and travel with the processor, so a
 *  render never needs them. Any failure of `process` becomes a ProcessorFailure with its message. */
export const make = <E, R>(options: {
  readonly key: string;
  readonly process: (stem: Stem) => Effect.Effect<Processed, E, R>;
}): Effect.Effect<AudioProcessor, never, R> =>
  Effect.map(Effect.context<R>(), (context): AudioProcessor => ({
    key: options.key,
    process: (stem) =>
      options.process(stem).pipe(
        Effect.provideContext(context),
        Effect.mapError((e) => (e instanceof ProcessorFailure ? e : new ProcessorFailure({ processor: options.key, stem: stem.name, message: messageOf(e) }))),
      ),
  }));

/** A processor from a plain function of the samples: it gets the stem decoded and returns the
 *  processed samples. For processing that needs nothing but the audio (gain, filters, a gate). */
export const fromPcm = (options: {
  readonly key: string;
  readonly process: (pcm: PcmAudio, stem: Stem) => PcmAudio;
}): AudioProcessor => ({
  key: options.key,
  process: (stem) =>
    Effect.flatMap(stem.pcm, (pcm) =>
      Effect.try({
        try: (): Processed => ({ pcm: options.process(pcm, stem) }),
        catch: (e) => new ProcessorFailure({ processor: options.key, stem: stem.name, message: messageOf(e) }),
      })),
});
