// Optional native media service. The SDK never imports this package or downloads tools.
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { Context, Effect, FileSystem, Layer, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Movie, type ProxyBatch, segmentName } from "./mp4.ts";

export { Movie };
export const MEDIA_PROTOCOL = 1;
export class MediaError extends Schema.TaggedError<MediaError>()("MediaError", {
  operation: Schema.String, message: Schema.String,
}) {}

const Packet = Schema.Struct({
  offset: Schema.Int, size: Schema.Int, mask_offset: Schema.Int, mask_size: Schema.Int,
  pts: Schema.Int, dts: Schema.Int, duration: Schema.Int, key: Schema.Boolean,
});
const Index = Schema.Struct({
  protocol: Schema.Literal(MEDIA_PROTOCOL),
  format: Schema.Struct({ format_name: Schema.String, duration: Schema.String }),
  streams: Schema.Array(Schema.Struct({
    codec_name: Schema.String, codec_type: Schema.Literals(["video", "audio"]),
    time_base: Schema.String, duration_ts: Schema.Int, config_offset: Schema.Int, config_length: Schema.Int,
    width: Schema.optional(Schema.Int), height: Schema.optional(Schema.Int),
    channels: Schema.optional(Schema.Int), sample_rate: Schema.optional(Schema.String),
    nb_frames: Schema.optional(Schema.String), r_frame_rate: Schema.optional(Schema.String),
    full_range: Schema.optional(Schema.Boolean), masks: Schema.optional(Schema.Int), keyframes: Schema.optional(Schema.Int),
    packets: Schema.optional(Schema.Array(Packet)),
  })),
});
export type MediaIndex = typeof Index.Type;
export type AccessUnit = typeof Packet.Type;

const failed = (operation: string, message: string) => new MediaError({ operation, message });
const command = Effect.fn("NativeMedia.command")(function* (file: string, args: string[]) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const proc = yield* spawner.spawn(ChildProcess.make(file, args, { forceKillAfter: "2 seconds" }));
  const output = proc.stdout.pipe(Stream.decodeText(), Stream.mkString);
  const diagnostic = proc.stderr.pipe(Stream.decodeText(), Stream.runFold(() => "", (tail, chunk) => (tail + chunk).slice(-2048)));
  const [stdout, stderr, code] = yield* Effect.all([output, diagnostic, proc.exitCode], { concurrency: 3 }).pipe(
    Effect.timeoutOrElse({ duration: "2 hours", orElse: () => Effect.fail(failed(file, "Media worker timed out")) }),
  );
  if (code !== 0) return yield* failed(file, stderr.trim() || "Exited with " + code);
  return stdout;
}, Effect.scoped);

export const digest = Effect.fn("NativeMedia.digest")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const hash = createHash("sha256");
  yield* fs.stream(path).pipe(Stream.runForEach(chunk => Effect.sync(() => hash.update(chunk))));
  return hash.digest("hex");
});

const readRange = Effect.fn("NativeMedia.readRange")(function* (file: string, offset: number, length: number) {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length <= 0 || length > 32 * 1024 * 1024)
    return yield* failed("demux", "Invalid packet extent");
  const bytes = yield* Effect.tryPromise({
    try: () => Bun.file(file).slice(offset, offset + length).bytes(),
    catch: error => failed("demux", String(error)),
  });
  if (bytes.length !== length) return yield* failed("demux", "Truncated packet");
  return bytes;
});

export interface MediaOptions {
  readonly cache: string;
  readonly bin?: string;
  readonly apple?: boolean;
}
export interface Stem { readonly path: string; readonly gain: number }

export const makeMedia = Effect.fn("NativeMedia.install")(function* (options: MediaOptions) {
  const fs = yield* FileSystem.FileSystem;
  const apple = options.apple ?? process.platform === "darwin";
  const bin = yield* Effect.try({
    try: () => {
      if (options.bin) return resolve(options.bin);
      if (import.meta.file.endsWith(".ts")) return join(import.meta.dir, apple ? "../../renderer-apple/target/bin" : "../../media-linux-x64/target/bin");
      const pkg = apple ? "@tongue-core/renderer-apple" : "@tongue-core/media-linux-x64";
      try {
        return join(dirname(Bun.resolveSync(pkg + "/package.json", import.meta.dir)), "target/bin");
      } catch (cause) {
        if (apple) throw cause;
        // The Apple-first release uses the existing Linux-only host as the
        // source of the same checksummed media tools until the split ships.
        return join(dirname(Bun.resolveSync("tongue-linux-runtime", import.meta.dir)), "../target/bin");
      }
    },
    catch: () => failed("install", "Missing native media tools for " + process.platform + "/" + process.arch),
  });
  const manifest = yield* fs.readFileString(join(bin, apple ? "apple.sha256" : "manifest.sha256"));
  for (const name of apple ? ["inspect", "audio"] : ["inspect", "audio", "lib/libfdk-aac.so.2", "lib/libsndfile.so.1", "lib/libsoxr.so.0"]) {
    const hash = yield* digest(join(bin, name));
    if (!manifest.split("\n").includes(hash + "  " + name)) return yield* failed("install", "Checksum mismatch for " + name);
  }
  const runtime = createHash("sha256").update(manifest).digest("hex");
  const cache = resolve(options.cache, "pcm-v" + MEDIA_PROTOCOL, runtime);
  const audio = join(bin, "audio");

  /** Request metadata alone, or a page of up to 1024 samples per track starting in decode order. */
  const inspect = Effect.fn("NativeMedia.inspect")(function* (path: string, start?: number) {
    const result = yield* command(join(bin, "inspect"), start === undefined ? [path] : [path, "--packets", String(start)]);
    return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Index))(result);
  });

  const demux = Effect.fn("NativeMedia.demux")(function* (path: string, unit: AccessUnit) {
    const bytes = yield* readRange(path, unit.offset, unit.size);
    const mask = unit.mask_size ? yield* readRange(path, unit.mask_offset, unit.mask_size) : undefined;
    return { bytes, mask };
  });

  // The child never writes the destination. Interrupted jobs discard the staging directory.
  const publish = Effect.fn("NativeMedia.publish")(function* (out: string, run: (tmp: string) => ReturnType<typeof command>) {
    const directory = dirname(resolve(out));
    yield* fs.makeDirectory(directory, { recursive: true });
    const dir = yield* fs.makeTempDirectoryScoped({ directory, prefix: ".media-" });
    const path = join(dir, "output");
    yield* run(path);
    yield* fs.rename(path, out);
    return out;
  }, Effect.scoped);

  const prepare = Effect.fn("NativeMedia.prepare")(function* (path: string) {
    const key = yield* digest(path);
    const wav = join(cache, key + ".wav");
    const stamp = wav + ".sha256";
    if ((yield* fs.exists(stamp)) && (yield* fs.exists(wav)) && (yield* fs.readFileString(stamp)) === (yield* digest(wav)))
      return { path: wav, hit: true };
    const source = yield* inspect(path);
    yield* fs.makeDirectory(cache, { recursive: true });
    const dir = yield* fs.makeTempDirectoryScoped({ directory: cache, prefix: ".decode-" });
    const tmp = join(dir, "audio.wav");
    if (!apple && source.format.format_name === "mp4") {
      const spool = join(dir, "audio.bin");
      yield* command(join(bin, "inspect"), [path, "--aac", spool]);
      yield* command(audio, ["decode-aac", spool, tmp]);
    } else {
      const track = source.streams.find(s => s.codec_type === "audio");
      const length = apple && track?.codec_name === "aac" && track.time_base === "1/48000" ? [String(track.duration_ts)] : [];
      yield* command(audio, ["decode", path, tmp, ...length]);
    }
    if ((yield* digest(path)) !== key) return yield* failed("prepare", "Source changed during conversion");
    yield* fs.writeFileString(tmp + ".sha256", yield* digest(tmp));
    yield* fs.rename(tmp, wav);
    yield* fs.rename(tmp + ".sha256", stamp);
    return { path: wav, hit: false };
  }, Effect.scoped);

  const mix = (stems: readonly Stem[], samples: number, out: string) =>
    publish(out, tmp => command(audio, ["mix", tmp, String(samples), ...stems.flatMap(s => [s.path, String(s.gain)])]));
  const encode = (wav: string, start: number, samples: number, out: string, bitrate = 192000) =>
    publish(out, tmp => command(audio, ["encode", wav, tmp, String(start), String(samples), String(bitrate)]));
  const packer = join(import.meta.dir, import.meta.file.endsWith(".ts") ? "mp4.ts" : "mp4.js");
  const packageMovie = (movie: Movie, out: string) =>
    publish(out, tmp => command(process.execPath, [packer, JSON.stringify(movie), tmp]));

  const packageProxy = Effect.fn("NativeMedia.packageProxy")(function* (batch: ProxyBatch, directory: string) {
    const tmp = yield* fs.makeTempDirectoryScoped({ directory, prefix: ".media-" });
    yield* command(process.execPath, [packer, JSON.stringify(batch), tmp, "proxy"]);
    for (let i = 0; i * batch.segment < batch.frames; i++) {
      const file = segmentName(i) + ".mp4";
      yield* fs.rename(join(tmp, file), join(directory, file));
    }
  }, Effect.scoped);

  return { runtime, packageProxy, cacheRoot: resolve(options.cache), inspect, demux, readRange, prepare, mix, encode, packageMovie };
});

export class NativeMedia extends Context.Service<NativeMedia, Effect.Success<ReturnType<typeof makeMedia>>>()("@tongue-core/renderer/NativeMedia") {
  static layer(options: MediaOptions) { return Layer.effect(NativeMedia, makeMedia(options)); }
}
