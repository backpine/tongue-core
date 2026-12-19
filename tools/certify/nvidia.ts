// Run the pinned films through a CLI (workspace or installed) and verify the
// decoded results independently. FFmpeg is disabled in the renderer process.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Effect, Schema } from "effect";
import { TongueServices } from "@tongue-core/sdk";
import { Metrics } from "../../packages/renderer/src/video/protocol.ts";
import { readBundle, sha } from "./bundle.ts";
import { inspect } from "./check.ts";
import { decodeMovie } from "./reference.ts";
import { checkPicture, deliverySound } from "./validation.ts";
import reference from "./reference.json";

const [bundle, capture, folder, entry] = process.argv.slice(2);
if (!bundle || !capture || !folder) throw new Error("Expected BUNDLE PINNED_RAW OUTPUT [CLI]");
const root = resolve(bundle);
const out = resolve(folder);
const cli = resolve(entry ?? "packages/cli/src/bin.ts");
const parse = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  raster: Schema.Literal("gpu"), encoder: Schema.Literal("nvenc-h264 qp 12"),
  profile: Schema.Struct({ device: Schema.Struct({
    provider: Schema.Literal("nvidia-linux-sdr"), node: Schema.NonEmptyString,
    backendPackage: Schema.Struct({ name: Schema.Literal("@tongue-core/renderer-nvidia"), sha256: Schema.NonEmptyString }),
    fallbackReason: Schema.optional(Schema.Never), workers: Schema.Array(Metrics),
  }) }),
})));
const run = Effect.gen(function* () {
  const { cases } = yield* readBundle(root, reference.digest);
  const hashes = new Map(Object.entries(reference.hashes));
  const devices = new Set<string>();
  const failures = [];
  mkdirSync(out);
  for (const c of cases) {
    const dir = join(out, c.id);
    cpSync(join(root, c.id), dir, { recursive: true });
    const movie = join(dir, "movie.mp4");
    const render = () => Bun.spawnSync([process.execPath, cli, "render", "film.tsx", "--renderer", "nvidia",
      "--workers", "1", "--json", "--out", movie], { cwd: dir, env: { ...process.env,
      TONGUE_FFMPEG: "/unavailable/ffmpeg", TONGUE_FFPROBE: "/unavailable/ffprobe" } });
    let result = render();
    const alpha = c.id === "black" || c.id === "white";
    const resized = alpha && result.exitCode !== 0 && result.stderr.includes("NVDEC needs at least 128x128");
    if (resized) {
      // Blackwell can't decode the original 160x90 VP9 stream. Qualify the
      // alpha semantics separately at the film's full output dimensions.
      const scale = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", "-c:v", "libvpx-vp9", "-i",
        join(root, c.id, "stripe.webm"), "-vf", "scale=320:180:flags=bilinear", "-pix_fmt", "yuva420p",
        "-c:v", "libvpx-vp9", "-auto-alt-ref", "0", "-lossless", "1", join(dir, "stripe.webm")]);
      assert.equal(scale.exitCode, 0, scale.stderr.toString());
      result = render();
    }
    assert.equal(result.exitCode, 0, c.id + " " + result.stderr);
    writeFileSync(join(dir, "result.json"), result.stdout);
    const { profile: { device } } = parse(result.stdout.toString());
    const worker = device.workers[0];
    assert(worker && device.workers.length === 1 && worker.device === device.node && worker.driver.includes(device.node));
    assert(worker.imports && worker.peakSurfaces && !worker.retainedSurfaces && !worker.hostFrames && worker.encoded === c.frames);
    if (c.features.includes("video")) assert(worker.decoded && worker.starts);
    if (alpha) assert.equal(worker.alphaFrames, c.frames);
    devices.add([worker.driver, device.backendPackage.sha256].join(" "));
    const raw: Uint8Array = readFileSync(join(capture, c.id + ".i420"));
    const sound: Uint8Array = readFileSync(join(capture, c.id + ".pcm"));
    assert.deepEqual(hashes.get(c.id), { video: sha(raw), audio: sha(sound) });
    const errors = yield* inspect(c, movie);
    const { yuv, pcm } = yield* decodeMovie(movie, c);
    const picture = checkPicture(c, raw, yuv, "nvidia");
    const audio = deliverySound(c.id, sound, pcm);
    if (audio) errors.push(audio);
    errors.push(...picture.errors);
    const label = c.id + (resized ? " (320x180 VP9, same reference thresholds)" : "");
    console.log(label, errors.length ? errors.join(", ") : "ok", picture.max, picture.worstPsnr);
    if (errors.length) failures.push(label);
  }
  assert.equal(devices.size, 1);
  assert.deepEqual(failures, []);
  console.log([...devices].join(", "));
});
await Effect.runPromise(run.pipe(Effect.provide(TongueServices.layer)));
