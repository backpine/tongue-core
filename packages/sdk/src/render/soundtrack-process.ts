import { Effect } from "effect";
import { join } from "node:path";
import { audioClips, busWindow, collectSounds, limitAudio, loadAssets, mix, readWav, SAMPLE_RATE, writeFloatWav, writeWav, type PcmAudio } from "@tongue-core/engine";
import type { FilmPlan } from "@tongue-core/film";
import { windowed, writeMixWindows } from "../sound/windowed.ts";
import { loadPlan } from "./film-loader.ts";
import { parseSoundJob, type FilmSource } from "./protocol.ts";

// The soundtrack, as its own process so it runs while the workers draw. Without sound processing
// ("mix"): the film's audio clips and the sounds its scenes make, mixed, cut to [from, to) and
// encoded to AAC, ready to be copied into the MP4 without re-encoding. With it, the coordinator
// runs the processors and has this process do the mixing around them: the stems and the bed
// ("stems"), adding processed audio back together ("sum"), and the limiter and the encode
// ("finish"). Plain TypeScript, like the render workers.
//   bun soundtrack-process.ts '<sound job json>'

const job = parseSoundJob(process.argv[2] ?? "");

const loadAudio = async (source: FilmSource, assetsDir: string) => {
  const plan = await loadPlan(source, assetsDir);
  const loaded = await loadAssets(plan.assets.filter((a) => a.kind === "audio"), (path) => Bun.file(join(assetsDir, path)).bytes());
  return { plan, loaded };
};

/** The film with only the given audio clips on its audio tracks (visual tracks as they are). */
const keepingAudio = (plan: FilmPlan, keep: (clip: string) => boolean): FilmPlan => ({
  ...plan,
  tracks: plan.tracks.map((t) => (t.kind === "audio" ? { ...t, clips: t.clips.filter((c) => keep(c.id)) } : t)),
});

/** Audio files of the same length added together, sample by sample, in order. */
async function sum(inputs: ReadonlyArray<string>): Promise<PcmAudio> {
  const parts = await Promise.all(inputs.map(async (file) => readWav(await Bun.file(file).bytes())));
  const [first, ...rest] = parts;
  if (!first) throw new Error("soundtrack: nothing to add together");
  const channels = first.channels.map((c) => Float32Array.from(c));
  for (const [i, part] of rest.entries()) {
    if (part.sampleRate !== first.sampleRate || part.channels.length !== first.channels.length || part.channels.some((c, k) => c.length !== (channels[k]?.length ?? -1))) {
      throw new Error(`soundtrack: ${inputs[i + 1] ?? "an input"} doesn't match ${inputs[0] ?? "the first input"} (rate, channels or length)`);
    }
    part.channels.forEach((c, k) => {
      const into = channels[k];
      if (into) for (let s = 0; s < into.length; s++) into[s] = (into[s] ?? 0) + (c[s] ?? 0);
    });
  }
  return { sampleRate: first.sampleRate, channels };
}

/** The 16-bit WAV of the whole film, cut to [from, to) and encoded to AAC. */
async function encode(pcm: PcmAudio, options: { readonly fps: number; readonly from: number; readonly to: number; readonly wav: string; readonly out: string; readonly bitrate: string; readonly ffmpeg: string | null }): Promise<void> {
  if (options.ffmpeg === null) {
    await Bun.write(options.out, writeWav(pcm));
    return;
  }
  await Bun.write(options.wav, writeWav(pcm));
  const proc = Bun.spawn([options.ffmpeg, "-hide_banner", "-v", "error", "-y", "-ss", String(options.from / options.fps), "-t", String((options.to - options.from) / options.fps), "-i", options.wav, "-c:a", "aac", "-b:a", options.bitrate, options.out], { stdout: "ignore", stderr: "pipe" });
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) {
    console.error(stderr.trim().slice(-800));
    process.exit(code);
  }
}

switch (job.mode) {
  case "mix": {
    const { plan, loaded } = await loadAudio(job.source, job.assetsDir);
    const clips = audioClips(plan, loaded);
    if (job.ffmpeg === null && windowed(plan)) {
      const BunFileSystem = await import("@effect/platform-bun/BunFileSystem");
      await Effect.runPromise(writeMixWindows(job.out, plan.fps, job.from, job.to, clips, range => collectSounds(plan, range))
        .pipe(Effect.provide(BunFileSystem.layer)));
      break;
    }
    const pcm = mix({ frames: plan.length, fps: plan.fps, clips, sounds: collectSounds(plan) });
    await encode(pcm, { ...job, fps: plan.fps });
    break;
  }
  case "stems": {
    const { plan, loaded } = await loadAudio(job.source, job.assetsDir);
    const whole = { fps: plan.fps, from: 0, to: plan.length };
    const taken = new Set(job.stems.flatMap((s) => s.clips));
    for (const stem of job.stems) {
      const clips = new Set(stem.clips);
      await Bun.write(stem.out, writeFloatWav(busWindow({ ...whole, clips: audioClips(keepingAudio(plan, (id) => clips.has(id)), loaded), sounds: [] })));
    }
    await Bun.write(job.bed, writeFloatWav(busWindow({ ...whole, clips: audioClips(keepingAudio(plan, (id) => !taken.has(id)), loaded), sounds: collectSounds(plan) })));
    break;
  }
  case "sum":
    await Bun.write(job.out, writeFloatWav(await sum(job.inputs)));
    break;
  case "finish": {
    const pcm = limitAudio(await sum(job.inputs));
    if (pcm.sampleRate !== SAMPLE_RATE) throw new Error(`soundtrack: expected ${SAMPLE_RATE} Hz audio, not ${pcm.sampleRate}`);
    await encode(pcm, job);
    break;
  }
}
