import { resolve } from "node:path";
import { BlobSource, Input, MP4 } from "mediabunny";
import { catalogue, films, studies } from "../examples/catalogue.tsx";
import type { Plan } from "./plan.ts";

export const output = resolve(import.meta.dir, "../out");

export function select(group: string): readonly Plan[] {
  if (group === "all") return catalogue;
  if (group === "films") return films;
  if (group === "studies") return studies;
  const matching = catalogue.filter(plan => plan.id === group);
  if (!matching.length) throw new Error("Choose all, films, studies or a film ID");
  return matching;
}

export async function verify(plan: Plan, directory = output) {
  const file = Bun.file(resolve(directory, plan.id + ".mp4"));
  if (!(await file.exists())) throw new Error("Missing MP4: " + plan.id);
  using input = new Input({ source: new BlobSource(file), formats: [MP4] });
  const video = await input.getPrimaryVideoTrack();
  if (!video || await video.getCodec() !== "avc") throw new Error(plan.id + " is missing its H.264 video track");
  const [width, height, stats, seconds, audio] = await Promise.all([
    video.getDisplayWidth(), video.getDisplayHeight(), video.computePacketStats(), input.computeDuration([video]), input.getPrimaryAudioTrack(),
  ]);
  const sound = audio ? await audio.getCodec() : null;
  if (stats.packetCount !== plan.frames || Math.abs(seconds - plan.frames / plan.fps) > 0.005
      || Math.abs(stats.averagePacketRate - plan.fps) > 0.01) {
    throw new Error(plan.id + " has unexpected frame timing");
  }
  if (Math.abs(width / height - plan.width / plan.height) > 0.018) throw new Error(plan.id + " has the wrong aspect ratio");
  if (plan.score ? sound !== "aac" : sound !== null) throw new Error(plan.id + " has an unexpected audio track");
  return { id: plan.id, title: plan.title, width, height, fps: plan.fps, frames: stats.packetCount, seconds, sound, bytes: file.size };
}

if (import.meta.main) {
  const results = [];
  for (const plan of select(Bun.argv[2] ?? "all")) results.push(await verify(plan));
  await Bun.write(resolve(output, "verified-" + (Bun.argv[2] ?? "all") + ".json"), JSON.stringify(results, null, 2) + "\n");
  console.log(results.length + " MP4 files verified");
}
