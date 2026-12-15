import { createHash } from "node:crypto";
import { join } from "node:path";
import { readWav, SAMPLE_RATE, writeFloatWav, type PcmAudio } from "@tongue-core/engine";
import type { ClipPlan, Json } from "@tongue-core/film";
import { Effect, FileSystem, Schema } from "effect";
import { messageOf, ProcessorFailure, RenderFailure } from "../errors.ts";
import type { OpenFilm } from "../project.ts";
import { entry } from "../render/entries.ts";
import type { RenderEvent, SoundReport } from "../render/events.ts";
import { workerMessage, type SoundJob } from "../render/protocol.ts";
import { runTool } from "../tools.ts";
import type { AudioProcessor, Processed, Stem } from "./AudioProcessor.ts";
import { windowed } from "./windowed.ts";
import { processes, type SoundPlan } from "./Sound.ts";

// The soundtrack of a render, made while the workers draw. Without sound processing the soundtrack
// process mixes and encodes it in one go, as it always has. With it:
//
//   soundtrack process: stems  ──▶ stem-0.wav … (the selected clips)   bed.wav (everything else)
//   here:               each stem through its processors (cached)  ──▶ processed stems
//   soundtrack process: sum    ──▶ the mix, through the master processors, if there are any
//   soundtrack process: finish ──▶ limiter, cut to [from, to), AAC
//
// Stems cover the whole film from its first frame, so a processor hears the same audio whatever
// range is rendered, and its result can be reused. A result is cached by the processor's key and
// the exact audio it was given, in .tongue/cache/sound: rendering again after changing anything
// that doesn't change that audio (the picture, other tracks) doesn't run the processor again.

export interface SoundtrackRequest {
  readonly sound: SoundPlan;
  /** Film frames [from, to) the render covers. */
  readonly from: number;
  readonly to: number;
  /** The render's own folder (removed when it ends). */
  readonly work: string;
  readonly bitrate: string;
  /** null requests a mixed PCM bus for a provider-owned audio encoder. */
  readonly ffmpeg: string | null;
  readonly emit: (event: RenderEvent) => Effect.Effect<void>;
}

/** Results cached under another version are never read: bump it when what a cached file holds changes. */
const CACHE_VERSION = 1;
/** Processed stems kept in the cache: the newest this many. */
const KEPT = 32;

const sha256 = (data: Uint8Array | string): string => createHash("sha256").update(data).digest("hex");
const decodeReport = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));

/** Runs the soundtrack process with `job`. */
const soundtrackProcess = (film: OpenFilm, job: SoundJob) =>
  runTool(process.execPath, [entry("soundtrack-process"), workerMessage(job)], { cwd: film.project.root }).pipe(
    Effect.mapError((e) => new RenderFailure({ message: `The soundtrack failed: ${e.message}` })),
  );

/** `pcm` as a stem must be: the stem's rate, channels and length, and nothing but finite numbers. */
const checked = (pcm: PcmAudio, stem: Stem, processor: string): Effect.Effect<PcmAudio, ProcessorFailure> => {
  const fail = (why: string) => Effect.fail(new ProcessorFailure({ processor, stem: stem.name, message: `Sound processor "${processor}" on ${stem.name}: ${why}` }));
  if (pcm.sampleRate !== stem.sampleRate) return fail(`it returned ${pcm.sampleRate} Hz audio; it must return ${stem.sampleRate} Hz.`);
  if (pcm.channels.length !== stem.channels) return fail(`it returned ${pcm.channels.length} channel${pcm.channels.length === 1 ? "" : "s"}; it must return ${stem.channels}.`);
  for (const [c, channel] of pcm.channels.entries()) {
    if (channel.length !== stem.samples) return fail(`it returned ${channel.length} samples per channel; it must return exactly ${stem.samples} (the whole film at ${stem.sampleRate} Hz), so the sound stays in sync with the picture.`);
    for (let i = 0; i < channel.length; i++) {
      if (!Number.isFinite(channel[i])) return fail(`sample ${i} of channel ${c} isn't a finite number.`);
    }
  }
  return Effect.succeed(pcm);
};

/** Keeps the newest KEPT results in the cache. */
const prune = Effect.fnUntraced(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const names = (yield* fs.readDirectory(dir)).filter((n) => n.endsWith(".wav") && !n.startsWith("."));
  if (names.length <= KEPT) return;
  const dated = yield* Effect.forEach(names, (name) =>
    fs.stat(join(dir, name)).pipe(Effect.map((info) => ({ name, at: info.mtime._tag === "Some" ? info.mtime.value.getTime() : 0 }))));
  for (const old of dated.sort((a, b) => b.at - a.at).slice(KEPT)) {
    yield* fs.remove(join(dir, old.name), { force: true });
    yield* fs.remove(join(dir, old.name.replace(/\.wav$/, ".json")), { force: true });
  }
}, (effect) => Effect.ignore(effect));

/** One processor on one stem: from the cache when it has already processed this exact audio,
 *  else run, checked and kept. Returns the processed stem's file. */
const runProcessor = Effect.fn("Sound.runProcessor")(function* (
  film: OpenFilm,
  request: SoundtrackRequest,
  target: { readonly name: string; readonly clips: ReadonlyArray<ClipPlan>; readonly input: string; readonly step: number },
  processor: AudioProcessor,
) {
  const fs = yield* FileSystem.FileSystem;
  const cacheDir = join(film.project.workDir, "cache", "sound");
  const internal = (message: string) => new RenderFailure({ message: `Sound processing (${target.name}): ${message}` });
  const decode = (file: string) =>
    fs.readFile(file).pipe(
      Effect.mapError((e) => new ProcessorFailure({ processor: processor.key, stem: target.name, message: `${file} can't be read: ${e.message}` })),
      Effect.flatMap((bytes) => Effect.try({ try: () => readWav(bytes), catch: (e) => new ProcessorFailure({ processor: processor.key, stem: target.name, message: `${file} isn't a WAV the SDK can read: ${messageOf(e)}` }) })),
    );
  const input = yield* fs.readFile(target.input).pipe(Effect.mapError((e) => internal(e.message)));
  const key = sha256(`tongue-sound/${CACHE_VERSION}\0${processor.key}\0${sha256(input)}`);
  const cached = join(cacheDir, `${key}.wav`);
  const reportFile = join(cacheDir, `${key}.json`);
  const base = { stem: target.name, clips: target.clips.map((c) => c.id), processor: processor.key };
  const event = (phase: "started" | "progress" | "done" | "cached", progress: number) => request.emit({ _tag: "Sound", stem: target.name, processor: processor.key, phase, progress });

  if (yield* fs.exists(cached).pipe(Effect.orElseSucceed(() => false))) {
    const report: Json | null = yield* fs.readFileString(reportFile).pipe(Effect.flatMap(decodeReport), Effect.orElseSucceed(() => null));
    yield* event("cached", 1);
    const out: SoundReport = { ...base, cached: true, seconds: 0, report };
    return { file: cached, report: out };
  }

  yield* event("started", 0);
  const workDir = join(request.work, "sound", String(target.step));
  yield* fs.makeDirectory(workDir, { recursive: true }).pipe(Effect.mapError((e) => internal(e.message)));
  const samples = Math.ceil((film.plan.length / film.plan.fps) * SAMPLE_RATE);
  let reported = 0;
  const stem: Stem = {
    name: target.name, plan: film.plan, clips: target.clips, sampleRate: SAMPLE_RATE, channels: 2, samples,
    file: target.input, pcm: decode(target.input), workDir,
    progress: (fraction) => Effect.suspend(() => {
      const value = Math.min(1, Math.max(0, fraction));
      if (value - reported < 0.01 && value < 1) return Effect.void;
      reported = value;
      return event("progress", value);
    }),
  };
  const started = performance.now();
  const output: Processed = yield* processor.process(stem).pipe(
    Effect.catchDefect((defect) => Effect.fail(new ProcessorFailure({ processor: processor.key, stem: target.name, message: `Sound processor "${processor.key}" on ${target.name} died: ${messageOf(defect)}` }))),
  );
  const pcm = yield* checked("pcm" in output ? output.pcm : yield* decode(output.file), stem, processor.key);
  const seconds = (performance.now() - started) / 1000;

  // Written beside the cache under a name of its own, then moved into place: a result is whole or
  // not there, even with renders side by side.
  yield* fs.makeDirectory(cacheDir, { recursive: true }).pipe(Effect.mapError((e) => internal(e.message)));
  const partial = join(cacheDir, `.${key}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
  const report: Json | null = output.report ?? null;
  yield* fs.writeFile(partial, writeFloatWav(pcm)).pipe(Effect.mapError((e) => internal(e.message)));
  if (report !== null) yield* fs.writeFileString(reportFile, JSON.stringify(report)).pipe(Effect.mapError((e) => internal(e.message)));
  yield* fs.rename(partial, cached).pipe(Effect.mapError((e) => internal(e.message)));
  yield* prune(cacheDir);
  yield* event("done", 1);
  const out: SoundReport = { ...base, cached: false, seconds, report };
  return { file: cached, report: out };
});

/** A stem through its processors, in order: the last one's file, and what each did. */
const runChain = Effect.fnUntraced(function* (
  film: OpenFilm,
  request: SoundtrackRequest,
  target: { readonly name: string; readonly clips: ReadonlyArray<ClipPlan>; readonly input: string },
  processors: ReadonlyArray<AudioProcessor>,
  steps: { next: number },
) {
  let input = target.input;
  const reports: Array<SoundReport> = [];
  for (const processor of processors) {
    const done = yield* runProcessor(film, request, { ...target, input, step: steps.next++ }, processor);
    input = done.file;
    reports.push(done.report);
  }
  return { file: input, reports };
});

/** The render's soundtrack as an AAC file of [from, to), and what sound processing ran. */
export const renderSoundtrack = Effect.fn("renderSoundtrack")(function* (film: OpenFilm, request: SoundtrackRequest) {
  const { sound, work, from, to, bitrate, ffmpeg } = request;
  const audio = join(work, ffmpeg === null ? "mix.pcm.wav" : "audio.m4a");
  if (!processes(sound)) {
    yield* soundtrackProcess(film, { mode: "mix", source: film.source, assetsDir: film.project.assetsDir, from, to, wav: join(work, "mix.wav"), out: audio, bitrate, ffmpeg });
    const none: ReadonlyArray<SoundReport> = [];
    const audioStart = ffmpeg === null && !windowed(film.plan) ? from : 0;
    return { audio, sound: none, audioStart };
  }
  const stems = sound.stems.map((stem, i) => ({ ...stem, input: join(work, `stem-${i}.wav`) }));
  const bed = join(work, "bed.wav");
  yield* soundtrackProcess(film, { mode: "stems", source: film.source, assetsDir: film.project.assetsDir, stems: stems.map((s) => ({ clips: s.clips.map((c) => c.id), out: s.input })), bed });

  const steps = { next: 0 };
  const reports: Array<SoundReport> = [];
  let inputs: ReadonlyArray<string> = [bed];
  for (const stem of stems) {
    const done = yield* runChain(film, request, stem, stem.processors, steps);
    inputs = [...inputs, done.file];
    reports.push(...done.reports);
  }
  if (sound.master.length > 0) {
    const mixed = join(work, "mix.wav");
    yield* soundtrackProcess(film, { mode: "sum", inputs, out: mixed });
    const every = film.plan.tracks.filter((t) => t.kind === "audio").flatMap((t) => t.clips).filter((c) => c.source.kind === "audio");
    const done = yield* runChain(film, request, { name: "master", clips: every, input: mixed }, sound.master, steps);
    inputs = [done.file];
    reports.push(...done.reports);
  }
  yield* soundtrackProcess(film, { mode: "finish", inputs, fps: film.plan.fps, from, to, wav: join(work, "mix-16.wav"), out: audio, bitrate, ffmpeg });
  const out: ReadonlyArray<SoundReport> = reports;
  return { audio, sound: out, audioStart: ffmpeg === null ? from : 0 };
});
