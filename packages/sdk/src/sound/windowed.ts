import { Effect, FileSystem } from "effect";
import { mixWindow, SAMPLE_RATE, SOUND_SECONDS, writeWav, type ClipAudio, type SoundEvent } from "@tongue-core/engine";
import type { FilmPlan } from "@tongue-core/film";

// Stretched audio depends on previous grains. Keep the original full mix for
// those clips and for processor stems that need the entire bus.
export function windowed(plan: FilmPlan) {
  return plan.length > 30 * plan.fps && SAMPLE_RATE % plan.fps === 0 &&
    !plan.tracks.some(t => t.kind === "audio" && t.clips.some(c => c.source.kind === "audio" && c.source.speed !== 1));
}

export const writeMixWindows = Effect.fn("Sound.writeMixWindows")(function* (
  path: string, fps: number, start: number, end: number, clips: readonly ClipAudio[],
  sounds: (range: { from: number; to: number }) => readonly SoundEvent[],
) {
  const fs = yield* FileSystem.FileSystem;
  const file = yield* fs.open(path, { flag: "wx" });
  const samples = SAMPLE_RATE / fps;
  const dataBytes = (end - start) * samples * 4;
  for (let from = start; from < end; from += 4 * fps) {
    const to = Math.min(end, from + 4 * fps);
    const events = sounds({ from: Math.max(0, from - Math.ceil(SOUND_SECONDS * fps) - 1), to: to + 1 });
    const pcm = mixWindow({ fps, clips, sounds: events, from, to });
    // Ignore an extra sample when rounding at a fractional second boundary.
    const channels = pcm.channels.map(channel => channel.subarray(0, (to - from) * samples));
    const bytes = writeWav({ ...pcm, channels }, undefined, from * samples);
    if (from === start) {
      const header = new DataView(bytes.buffer, bytes.byteOffset, 44);
      header.setUint32(4, 36 + dataBytes, true);
      header.setUint32(40, dataBytes, true);
    }
    yield* file.writeAll(from === start ? bytes : bytes.subarray(44));
  }
}, Effect.scoped);
