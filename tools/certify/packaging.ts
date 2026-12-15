// Run separately on the host, after the native-only trace is closed. Decode the fixed
// elementary streams and require the container to deliver the same pixels and audio timing.
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { TongueServices } from "@tongue-core/sdk";
import { runToolBytes } from "../../packages/sdk/src/tools.ts";
import { inspect } from "./check.ts";
import { decodeMovie } from "./reference.ts";
import { sha, SuiteError } from "./bundle.ts";
import { checkSound } from "./validation.ts";

const check = Effect.fn("certify.packaging")(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const tmp = yield* fs.makeTempDirectoryScoped();
  const pcm = yield* fs.readFile(join(dir, "mix.wav"));
  for (const codec of ["h264", "hevc"]) {
    const movie = join(dir, codec + ".mp4");
    const c = { id: codec, width: 160, height: 90, frames: 30, fps: 30, features: ["encoding", "audio"] };
    const issues = yield* inspect(c, movie, codec);
    const { yuv, pcm: audio } = yield* decodeMovie(movie, c);
    const source = join(import.meta.dir, "../../packages/renderer/test/fixtures", codec === "h264" ? "264.bin" : "265.bin");
    const spool = Buffer.from(yield* fs.readFile(source));
    const packets: Buffer[] = [];
    for (let i = 0; i < spool.length;) {
      const end = i + 5 + spool.readUInt32BE(i);
      if (end > spool.length) return yield* new SuiteError({ message: "Truncated fixture" });
      packets.push(spool.subarray(i + 5, end));
      i = end;
    }
    const file = join(tmp, "input." + codec);
    yield* fs.writeFile(file, Buffer.concat(packets));
    const original = yield* runToolBytes("ffmpeg", ["-v", "error", "-xerror", "-i", file, "-pix_fmt", "yuv420p", "-f", "rawvideo", "-"]);
    if (sha(yuv) !== sha(original)) issues.push("changed video");
    const { rms } = checkSound(pcm.subarray(44), audio);
    if (rms > 800) issues.push("excessive decoded audio error");
    if (issues.length) return yield* new SuiteError({ message: codec + " " + issues.join(", ") });
    yield* Effect.log(codec + " matched 30 frames, 48000 stereo samples, RMS error " + rms.toFixed(2));
  }
}, Effect.scoped);
const dir = process.argv[2];
if (!dir) throw new Error("Expected native evidence directory");
await Effect.runPromise(check(dir).pipe(Effect.provide(TongueServices.layer)));
