import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audio, Clip, Film, narration, planFilm, Track, type ClipPlan } from "@tongue-core/film";
import { Context, Effect, Layer, Ref, Schema, Stream } from "effect";
import { openFilm, type OpenFilm } from "../src/project.ts";
import { renderVideo, renderVideoEvents, type VideoOptions } from "../src/render/pipeline.ts";
import * as AudioProcessor from "../src/sound/AudioProcessor.ts";
import * as Sound from "../src/sound/Sound.ts";
import * as TongueServices from "../src/TongueServices.ts";

// Sound processing in a render: which clips a rule takes, and, end to end on a copy of the tiny
// fixture (a 50-frame film with a one-second tone on its "sound" track), that processed audio
// lands in the MP4 in sync, checked, cached and reported.

const run = <A, E>(effect: Effect.Effect<A, E, TongueServices.TongueServices>) => Effect.runPromise(effect.pipe(Effect.provide(TongueServices.layer)));
const failure = <A, E>(effect: Effect.Effect<A, E, TongueServices.TongueServices>) => Effect.runPromise(Effect.flip(effect).pipe(Effect.provide(TongueServices.layer)));
const scratch = mkdtempSync(join(tmpdir(), "tongue-sound-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// ---------------------------------------------------------------- which clips a rule takes

const vo = audio("vo.wav", { name: "vo" });
const music = audio("music.wav", { name: "music" });
const words = narration(vo, { fps: 30, frames: 30, words: [{ text: "hello", start: 0, end: 12 }, { text: "there", start: 14, end: 28 }] });
const plan = planFilm(
  <Film width={320} height={180} fps={30}>
    <Track id="picture"><Clip duration={90}><div /></Clip></Track>
    <Track id="voiceover">
      <Clip voice={words} id="vo-1" from={0} />
      <Clip audio={vo} id="vo-2" from={40} duration={30} />
    </Track>
    <Track id="music"><Clip audio={music} id="bed" from={0} duration={90} /></Track>
  </Film>,
  { media: { duration: () => 3 } },
);
const noop = AudioProcessor.fromPcm({ key: "test/noop", process: (pcm) => pcm });
const other = AudioProcessor.fromPcm({ key: "test/other", process: (pcm) => pcm });
const ids = (clips: ReadonlyArray<ClipPlan>) => clips.map((c) => c.id);

describe("Sound.plan", () => {
  test("a track, clips by id, the narration, and the whole mix", async () => {
    const resolved = await Effect.runPromise(Sound.plan(plan, [
      Sound.track("voiceover", noop),
      Sound.stem({ clips: ["bed"] }, other),
      Sound.master(noop),
    ]));
    expect(resolved.stems.map((s) => ({ name: s.name, clips: ids(s.clips), processors: s.processors.map((p) => p.key) }))).toEqual([
      { name: "track voiceover", clips: ["vo-1", "vo-2"], processors: ["test/noop"] },
      { name: "clips bed", clips: ["bed"], processors: ["test/other"] },
    ]);
    expect(resolved.master.map((p) => p.key)).toEqual(["test/noop"]);
    const voice = await Effect.runPromise(Sound.plan(plan, [Sound.stem({ voice: true }, noop)]));
    expect(voice.stems.map((s) => ({ name: s.name, clips: ids(s.clips) }))).toEqual([{ name: "narration", clips: ["vo-1"] }]);
  });

  test("rules with the same clips are one stem, its processors in order", async () => {
    const resolved = await Effect.runPromise(Sound.plan(plan, [Sound.track("voiceover", noop), Sound.stem({ clips: ["vo-2", "vo-1"] }, other)]));
    expect(resolved.stems.map((s) => s.processors.map((p) => p.key))).toEqual([["test/noop", "test/other"]]);
  });

  test("a selection with no clips makes no stem", async () => {
    const unnarrated = planFilm(<Film width={320} height={180} fps={30}><Track id="music"><Clip audio={music} id="bed" from={0} duration={30} /></Track></Film>, { media: { duration: () => 3 } });
    const resolved = await Effect.runPromise(Sound.plan(unnarrated, [Sound.stem({ voice: true }, noop)]));
    expect(Sound.processes(resolved)).toBe(false);
    expect(Sound.processes(await Effect.runPromise(Sound.plan(plan, [])))).toBe(false);
  });

  test("what the film doesn't have, a visual track, and overlapping stems are refused, saying what there is", async () => {
    const message = async (rules: ReadonlyArray<Sound.SoundRule>) => (await Effect.runPromise(Effect.flip(Sound.plan(plan, rules)))).message;
    expect(await message([Sound.track("voice", noop)])).toBe('Sound rule 1 selects the track "voice", which the film doesn\'t have (its audio tracks: voiceover, music).');
    expect(await message([Sound.track("picture", noop)])).toBe('Sound rule 1 selects the track "picture", which is a visual track; sound rules select audio tracks (voiceover, music).');
    expect(await message([Sound.stem({ clips: ["vo-2", "nope"] }, noop)])).toBe('Sound rule 1 selects "nope", which isn\'t an audio clip of the film (its audio clips: vo-1, vo-2, bed).');
    expect(await message([Sound.track("voiceover", noop), Sound.stem({ voice: true }, other)])).toBe(
      'Sound rule 2 (narration) takes "vo-1", which rule 1 (track voiceover) already takes; a clip goes into one stem. To put the same clips through two processors, give both rules the same selection: they run in order.',
    );
  });

  test("selections decode from data", () => {
    const decode = Schema.decodeUnknownSync(Schema.Array(Sound.AudioSelection));
    expect(decode([{ track: "voiceover" }, { clips: ["a"] }, { voice: true }])).toEqual([{ track: "voiceover" }, { clips: ["a"] }, { voice: true }]);
    expect(() => decode([{ voice: false }])).toThrow();
  });
});

// ---------------------------------------------------------------- end to end

/** A fresh copy of the tiny fixture, so each test has its own cache. */
const tiny = async (): Promise<OpenFilm> => {
  const dir = mkdtempSync(join(scratch, "tiny-"));
  cpSync(join(import.meta.dir, "fixtures/tiny"), dir, { recursive: true, filter: (src) => !/[/\\](\.tongue|out)$/.test(src) });
  return run(openFilm(join(dir, "film.tsx")));
};

const fast = { raster: "wasm", encoder: "x264", workers: 1, scale: 0.25 } satisfies VideoOptions;

/** The MP4's audio, mono, as 48 kHz floats. */
const audioOf = (file: string): Float32Array => {
  const r = Bun.spawnSync(["ffmpeg", "-v", "error", "-i", file, "-map", "0:a", "-ac", "1", "-ar", "48000", "-f", "f32le", "-"]);
  const bytes = new Uint8Array(r.stdout);
  return new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
};
const rms = (samples: Float32Array, fromSeconds: number, toSeconds: number): number => {
  const part = samples.subarray(Math.round(fromSeconds * 48000), Math.round(toSeconds * 48000));
  let sum = 0;
  for (const v of part) sum += v * v;
  return Math.sqrt(sum / Math.max(1, part.length));
};
const scaled = (key: string, gain: number) =>
  AudioProcessor.fromPcm({ key, process: (pcm) => ({ sampleRate: pcm.sampleRate, channels: pcm.channels.map((c) => c.map((v) => v * gain)) }) });

describe("rendering with sound processing", () => {
  test("only the selected track is processed, in sync with the picture, and reported", async () => {
    const film = await tiny();
    const dry = await run(renderVideo(film, { ...fast, out: join(film.project.root, "out/dry.mp4") }));
    expect(dry.sound).toEqual([]);
    // Silence the first half second of the tone: it must be silent exactly there in the MP4.
    const gate = AudioProcessor.fromPcm({
      key: "test/gate-half-second",
      process: (pcm) => ({ sampleRate: pcm.sampleRate, channels: pcm.channels.map((c) => c.map((v, i) => (i < 24000 ? 0 : v))) }),
    });
    const wet = await run(renderVideo(film, { ...fast, out: join(film.project.root, "out/wet.mp4"), sound: [Sound.track("sound", gate)] }));
    expect(wet.sound).toEqual([{ stem: "track sound", clips: ["tone"], processor: "test/gate-half-second", cached: false, seconds: expect.any(Number), report: null }]);
    const [a, b] = [audioOf(dry.out), audioOf(wet.out)];
    expect(rms(a, 0.05, 0.45)).toBeGreaterThan(0.02);
    expect(rms(b, 0.05, 0.45)).toBeLessThan(0.001);
    // After the gate the tone is untouched, sample for sample within AAC's error.
    expect(Math.abs(rms(b, 0.55, 0.95) - rms(a, 0.55, 0.95))).toBeLessThan(0.002);
  }, 60_000);

  test("a processor hears the whole film whatever range renders, and the master follows the stems", async () => {
    const film = await tiny();
    const heard = await run(Ref.make<ReadonlyArray<{ readonly name: string; readonly samples: number; readonly clips: ReadonlyArray<string> }>>([]));
    const spy = (key: string, gain: number) =>
      Effect.runSync(AudioProcessor.make({
        key,
        process: (stem) => Effect.gen(function* () {
          yield* Ref.update(heard, (all) => [...all, { name: stem.name, samples: stem.samples, clips: stem.clips.map((c) => c.id) }]);
          const pcm = yield* stem.pcm;
          expect(pcm.channels.map((c) => c.length)).toEqual([stem.samples, stem.samples]);
          return { pcm: { sampleRate: pcm.sampleRate, channels: pcm.channels.map((c) => c.map((v) => v * gain)) }, report: { gain } };
        }),
      }));
    const out = join(film.project.root, "out/part.mp4");
    const result = await run(renderVideo(film, { ...fast, out, from: 15, to: 45, sound: [Sound.track("sound", spy("test/half", 0.5)), Sound.master(spy("test/half-again", 0.5))] }));
    expect(await run(Ref.get(heard))).toEqual([
      { name: "track sound", samples: 80000, clips: ["tone"] },
      { name: "master", samples: 80000, clips: ["tone"] },
    ]);
    expect(result.sound.map((s) => [s.stem, s.processor, s.report])).toEqual([["track sound", "test/half", { gain: 0.5 }], ["master", "test/half-again", { gain: 0.5 }]]);
    const dry = await run(renderVideo(film, { ...fast, out: join(film.project.root, "out/part-dry.mp4"), from: 15, to: 45 }));
    const ratio = rms(audioOf(out), 0.05, 0.45) / rms(audioOf(dry.out), 0.05, 0.45);
    expect(ratio).toBeGreaterThan(0.23);
    expect(ratio).toBeLessThan(0.27);
  }, 60_000);

  test("two rules on the same track run in order; a processor may answer with a file", async () => {
    const film = await tiny();
    const copy = Effect.runSync(AudioProcessor.make({
      key: "test/file",
      process: (stem) => Effect.promise(async () => {
        const file = join(stem.workDir, "copy.wav");
        await Bun.write(file, Bun.file(stem.file));
        return { file };
      }),
    }));
    const result = await run(renderVideo(film, { ...fast, out: join(film.project.root, "out/chain.mp4"), sound: [Sound.track("sound", scaled("test/x0.5", 0.5)), Sound.track("sound", copy)] }));
    expect(result.sound.map((s) => s.processor)).toEqual(["test/x0.5", "test/file"]);
  }, 60_000);

  test("a processed stem is reused while its audio and the processor's key stay the same", async () => {
    const film = await tiny();
    const runs = await run(Ref.make(0));
    const counted = (key: string) => Effect.runSync(AudioProcessor.make({
      key,
      process: (stem) => Ref.update(runs, (n) => n + 1).pipe(Effect.andThen(stem.pcm), Effect.map((pcm) => ({ pcm, report: { note: "counted" } }))),
    }));
    const render = (key: string, name: string) => run(renderVideo(film, { ...fast, out: join(film.project.root, `out/${name}.mp4`), sound: [Sound.track("sound", counted(key))] }));
    expect((await render("test/counted", "first")).sound[0]).toMatchObject({ cached: false, report: { note: "counted" } });
    // Another range and size: the picture changes, the stem doesn't.
    const again = await run(renderVideo(film, { ...fast, scale: 0.5, from: 10, out: join(film.project.root, "out/again.mp4"), sound: [Sound.track("sound", counted("test/counted"))] }));
    expect(again.sound[0]).toMatchObject({ cached: true, seconds: 0, report: { note: "counted" } });
    expect(await run(Ref.get(runs))).toBe(1);
    await render("test/counted/v2", "renamed");
    expect(await run(Ref.get(runs))).toBe(2);
    expect(readdirSync(join(film.project.workDir, "cache/sound")).filter((n) => n.endsWith(".wav")).length).toBe(2);
  }, 60_000);

  test("audio that would break sync, or isn't audio, fails the render naming the processor", async () => {
    const film = await tiny();
    const out = join(film.project.root, "out/bad.mp4");
    const render = (processor: AudioProcessor.AudioProcessor) => failure(renderVideo(film, { ...fast, out, sound: [Sound.track("sound", processor)] }));
    const short = await render(AudioProcessor.fromPcm({ key: "test/short", process: (pcm) => ({ sampleRate: pcm.sampleRate, channels: pcm.channels.map((c) => c.slice(1)) }) }));
    expect(short).toMatchObject({ _tag: "ProcessorFailure", processor: "test/short", stem: "track sound" });
    expect(short.message).toBe('Sound processor "test/short" on track sound: it returned 79999 samples per channel; it must return exactly 80000 (the whole film at 48000 Hz), so the sound stays in sync with the picture.');
    const mono = await render(AudioProcessor.fromPcm({ key: "test/mono", process: (pcm) => ({ sampleRate: pcm.sampleRate, channels: pcm.channels.slice(0, 1) }) }));
    expect(mono.message).toEndWith("it returned 1 channel; it must return 2.");
    const rate = await render(AudioProcessor.fromPcm({ key: "test/rate", process: (pcm) => ({ sampleRate: 44100, channels: pcm.channels }) }));
    expect(rate.message).toEndWith("it returned 44100 Hz audio; it must return 48000 Hz.");
    const nan = await render(AudioProcessor.fromPcm({ key: "test/nan", process: (pcm) => ({ sampleRate: pcm.sampleRate, channels: pcm.channels.map((c) => c.map((v, i) => (i === 7 ? Number.NaN : v))) }) }));
    expect(nan.message).toEndWith("sample 7 of channel 0 isn't a finite number.");
  }, 60_000);

  test("a processor's own failures and defects become ProcessorFailure", async () => {
    class ModelMissing extends Schema.TaggedError<ModelMissing>()("ModelMissing", { message: Schema.String }) {}
    const film = await tiny();
    const out = join(film.project.root, "out/broken.mp4");
    const failing = Effect.runSync(AudioProcessor.make({ key: "test/fails", process: () => Effect.fail(new ModelMissing({ message: "the denoiser's model isn't installed" })) }));
    expect(await failure(renderVideo(film, { ...fast, out, sound: [Sound.track("sound", failing)] }))).toMatchObject({ _tag: "ProcessorFailure", processor: "test/fails", message: "the denoiser's model isn't installed" });
    const dying = Effect.runSync(AudioProcessor.make({ key: "test/dies", process: () => Effect.die(new Error("segfault in the model")) }));
    expect((await failure(renderVideo(film, { ...fast, out, sound: [Sound.track("sound", dying)] }))).message).toBe('Sound processor "test/dies" on track sound died: segfault in the model');
    const throwing = AudioProcessor.fromPcm({ key: "test/throws", process: () => { throw new Error("bad filter"); } });
    expect(await failure(renderVideo(film, { ...fast, out, sound: [Sound.track("sound", throwing)] }))).toMatchObject({ _tag: "ProcessorFailure", message: "bad filter" });
  }, 60_000);

  test("a processor brings the services it was made with: a render never needs them", async () => {
    class Gain extends Context.Service<Gain, { readonly factor: number }>()("test/Gain") {}
    const film = await tiny();
    const program = AudioProcessor.make({
      key: "test/service-gain",
      process: (stem) => Effect.gen(function* () {
        const { factor } = yield* Gain;
        const pcm = yield* stem.pcm;
        return { pcm: { sampleRate: pcm.sampleRate, channels: pcm.channels.map((c) => c.map((v) => v * factor)) }, report: { factor } };
      }),
    });
    const processor = await Effect.runPromise(program.pipe(Effect.provide(Layer.succeed(Gain, Gain.of({ factor: 0.25 })))));
    const result = await run(renderVideo(film, { ...fast, out: join(film.project.root, "out/service.mp4"), sound: [Sound.track("sound", processor)] }));
    expect(result.sound[0]?.report).toEqual({ factor: 0.25 });
  }, 60_000);

  test("rules that don't fit the film are refused before anything renders", async () => {
    const film = await tiny();
    const out = join(film.project.root, "out/refused.mp4");
    expect((await failure(renderVideo(film, { ...fast, out, sound: [Sound.track("voice", noop)] }))).message).toBe('Sound rule 1 selects the track "voice", which the film doesn\'t have (its audio tracks: sound).');
    expect((await failure(renderVideo(film, { ...fast, out, sound: [Sound.track("main", noop)] }))).message).toContain("is a visual track");
    expect(readdirSync(film.project.workDir)).not.toContain("render");
  }, 60_000);
});

describe("renderVideoEvents", () => {
  test("streams the render, sound processing included, and ends with the result", async () => {
    const film = await tiny();
    const reporting = Effect.runSync(AudioProcessor.make({
      key: "test/progress",
      process: (stem) => Effect.gen(function* () {
        yield* stem.progress(0.5);
        yield* stem.progress(0.501); // too small a step to report
        return { pcm: yield* stem.pcm };
      }),
    }));
    const events = await run(Stream.runCollect(renderVideoEvents(film, { ...fast, out: join(film.project.root, "out/events.mp4"), sound: [Sound.track("sound", reporting)] })));
    const tags = events.map((e) => e._tag);
    expect(tags[0]).toBe("Started");
    expect(tags.at(-1)).toBe("Done");
    expect(tags.at(-2)).toBe("Joining");
    expect(events.filter((e) => e._tag === "Sound").map((e) => (e._tag === "Sound" ? [e.phase, e.progress] : []))).toEqual([["started", 0], ["progress", 0.5], ["done", 1]]);
    const frames = events.filter((e) => e._tag === "Frames");
    expect(frames.at(-1)).toMatchObject({ frames: 50, total: 50 });
    const done = events.at(-1);
    expect(done?._tag === "Done" ? done.result.frames : 0).toBe(50);
  }, 60_000);

  test("a failed render fails the stream", async () => {
    const film = await tiny();
    const error = await failure(Stream.runCollect(renderVideoEvents(film, { ...fast, out: join(film.project.root, "out/x.mp4"), from: 40, to: 20 })));
    expect(error).toMatchObject({ _tag: "InvalidRequest" });
  });

  test("renderVideo's onStart and onProgress still hear the render", async () => {
    const film = await tiny();
    const heard: Array<string> = [];
    await run(renderVideo(film, {
      ...fast, out: join(film.project.root, "out/callbacks.mp4"),
      onStart: (start) => heard.push(`start ${start.frames}`),
      onProgress: (p) => heard.push(`progress ${p.frames}/${p.total}`),
    }));
    expect(heard[0]).toBe("start 50");
    expect(heard.at(-1)).toBe("progress 50/50");
  }, 60_000);
});
