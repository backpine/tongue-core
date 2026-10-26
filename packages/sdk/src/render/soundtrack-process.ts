import { join } from "node:path";
import { audioClips, collectSounds, loadAssets, mix, writeWav } from "@tongue-core/engine";
import { loadPlan } from "./film-loader.ts";
import { parseSource } from "./protocol.ts";
import { isRecord } from "../guards.ts";

// The soundtrack, as its own process so it runs while the workers draw: the film's audio clips and
// the sounds its scenes make, mixed, cut to [from, to) and encoded to AAC, ready to be copied into
// the MP4 without re-encoding.
//   bun soundtrack-process.ts '{"source", "assetsDir", "from", "to", "wav", "out", "bitrate", "ffmpeg"}'

const raw: unknown = JSON.parse(process.argv[2] ?? "{}");
if (!isRecord(raw)) throw new Error("soundtrack: bad arguments");
const { assetsDir, from, to, wav, out, bitrate, ffmpeg } = raw;
const source = parseSource(raw["source"], "soundtrack");
if (typeof assetsDir !== "string" || typeof from !== "number" || typeof to !== "number" || typeof wav !== "string" || typeof out !== "string" || typeof bitrate !== "string" || typeof ffmpeg !== "string") {
  throw new Error("soundtrack: bad arguments");
}

const plan = await loadPlan(source, assetsDir);
const loaded = await loadAssets(plan.assets.filter((a) => a.kind === "audio"), (path) => Bun.file(join(assetsDir, path)).bytes());
const pcm = mix({ frames: plan.length, fps: plan.fps, clips: audioClips(plan, loaded), sounds: collectSounds(plan) });
await Bun.write(wav, writeWav(pcm));
const proc = Bun.spawn([ffmpeg, "-hide_banner", "-v", "error", "-y", "-ss", String(from / plan.fps), "-t", String((to - from) / plan.fps), "-i", wav, "-c:a", "aac", "-b:a", bitrate, out], { stdout: "ignore", stderr: "pipe" });
const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
if (code !== 0) {
  console.error(stderr.trim().slice(-800));
  process.exit(code);
}
