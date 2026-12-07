import { resolve } from "node:path";
import { BlobSource, Input, MP4 } from "mediabunny";
import { inspectVideo, joinSegments } from "../bottle/mux.ts";
import type { Segment } from "../bottle/mux.ts";
import { pantryFilm } from "./film.tsx";

// Each approved take corresponds to one authored shot. Preserve its native H.264 packets and cadence.
const folder = resolve(import.meta.dir, "../out/pantry/finish");
const clips: { file: string; range: Segment }[] = [];
let frames = 0;
let width = 0;
let height = 0;
const fps = 24;
for (const shot of pantryFilm.shots) {
  const file = resolve(folder, shot.id + "-finish.mp4");
  using input = new Input({ source: new BlobSource(Bun.file(file)), formats: [MP4] });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error("Missing photographic take for " + shot.id);
  if (!clips.length) {
    width = await track.getDisplayWidth();
    height = await track.getDisplayHeight();
  }
  const { packetCount } = await track.computePacketStats();
  await inspectVideo(file, packetCount, width, height, fps);
  clips.push({ file, range: { start: frames, frames: packetCount } });
  frames += packetCount;
}
const output = resolve(folder, "white-oak-pantry-photographic.mp4");
const report = await joinSegments(clips, output, width, height, fps);
await Bun.write(output + ".json", JSON.stringify({ ...report, shots: clips }, null, 2));
console.log(output, report);
