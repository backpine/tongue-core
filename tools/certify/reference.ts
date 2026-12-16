// Generate new reference evidence only in a fresh folder. Updating the checked-in hashes is a review decision.
import { FileSystem, Schema, Effect } from "effect";
import { basename, join } from "node:path";
import { TongueServices } from "@tongue-core/sdk";
import { runTool, runToolBytes } from "../../packages/sdk/src/tools.ts";
import { Run } from "./run.ts";
import { sha, SuiteError, readBundle, type Studio } from "./bundle.ts";

export const readRun = Effect.fn("certify.readRun")(function* (dir: string, digest: string, cases: ReadonlyArray<Studio>) {
  const fs = yield* FileSystem.FileSystem;
  const run = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Run))(yield* fs.readFileString(join(dir, "run.json")));
  const ids = new Set(run.results.map(r => r.id));
  if (!run.build || run.digest !== digest || run.results.length !== cases.length || cases.some(c => !ids.has(c.id)))
    return yield* new SuiteError({ message: "Stale or incomplete run in " + dir });
  for (const row of run.results) {
    const c = cases.find(s => s.id === row.id);
    if (!c || c.width !== row.width || c.height !== row.height || c.frames !== row.frames ||
      sha(yield* fs.readFile(join(dir, row.id + ".mp4"))) !== row.sha256)
      return yield* new SuiteError({ message: "Invalid output " + row.id });
  }
  return run;
});

export const decodeMovie = Effect.fn("certify.decode")(function* (file: string, c: Studio, referenceContainer?: string) {
  const frames = c.width * c.height * 3 / 2 * c.frames;
  const samples = Math.round(c.frames * 48000 / c.fps) * 4;
  // Short fixtures only. Long integration cases need streaming comparison.
  if (frames > 128 * 1024 * 1024) return yield* new SuiteError({ message: "Reference capture limited to micro-studios" });
  const decode = (args: string[]) => runToolBytes("ffmpeg", ["-v", "error", "-xerror", "-i", file, ...args, "-"]);
  const yuv = yield* decode(["-map", "0:v:0", "-fps_mode", "passthrough", "-pix_fmt", "yuv420p", "-f", "rawvideo"]);
  // Only the approved Linux references need the original x86 AAC rounding.
  // The candidate is always decoded locally, outside its own process.
  const args = ["-map", "0:a:0", "-f", "s16le"];
  const audio = yield* referenceContainer ? runToolBytes("docker", [
    "exec", referenceContainer, "/usr/bin/qemu-x86_64-static", "-cpu", "max", "/usr/bin/ffmpeg",
    "-v", "error", "-xerror", "-i", "/reference/" + basename(file), ...args, "-",
  ]) : decode(args);
  if (yuv.length !== frames || audio.length < samples || audio.length >= samples + 4096)
    return yield* new SuiteError({ message: "Wrong number of frames or samples in " + file });
  // The AAC decoder can return padding at the end of the final access unit.
  return { yuv, pcm: audio.subarray(0, samples) };
});

const capture = Effect.fn("certify.capture")(function* (root: string, digest: string, dir: string, dest: string) {
  const fs = yield* FileSystem.FileSystem;
  const { cases } = yield* readBundle(root, digest);
  const run = yield* readRun(dir, digest, cases);
  if (run.results.some(r => r.raster !== "native" || r.encoder !== "x264 veryfast crf 0"))
    return yield* new SuiteError({ message: "Capture requires the native CPU raster with lossless x264" });
  yield* fs.makeDirectory(dest);
  const hashes: Record<string, { video: string; audio: string }> = {};
  for (const c of cases) {
    const { yuv, pcm } = yield* decodeMovie(join(dir, c.id + ".mp4"), c);
    yield* fs.writeFile(join(dest, c.id + ".i420"), yuv);
    yield* fs.writeFile(join(dest, c.id + ".pcm"), pcm);
    hashes[c.id] = { video: sha(yuv), audio: sha(pcm) };
  }
  const version = (tool: string) => runTool(tool, ["-version"]).pipe(Effect.map(r => r.stdout.split("\n")[0]));
  const record = { version: 1, digest, build: run.build, bun: run.bun, ffmpeg: yield* version("ffmpeg"), ffprobe: yield* version("ffprobe"), hashes };
  yield* fs.writeFileString(join(dest, "reference.json"), JSON.stringify(record, null, 2) + "\n");
});

if (import.meta.main) {
  const [root, digest, dir, dest] = process.argv.slice(2);
  if (!root || !digest || !dir || !dest) throw new Error("Expected BUNDLE DIGEST RUN FRESH_REFERENCE_DIR");
  await Effect.runPromise(capture(root, digest, dir, dest).pipe(Effect.provide(TongueServices.layer)));
}
