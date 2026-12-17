import { join } from "node:path";
import { Config, Effect, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { messageOf, ToolFailure } from "./errors.ts";

// The external tools the SDK runs: ffmpeg and ffprobe (media in and out). Text output (probes,
// muxing) goes through effect/process; large binary output (decoded audio and video) through
// Bun.spawn wrapped as a scoped resource, which is faster and safe with reused buffers.

// Preserve legacy PATH resolution outside the isolated native preparation path.
const legacyTool = (name: string) =>
  process.env["TONGUE_NATIVE_PREP"] === "1" ? "/unavailable/" + name : Bun.which(name) ?? name;
export const ffmpegPath = Config.String("TONGUE_FFMPEG").pipe(Config.withDefault(legacyTool("ffmpeg")));
export const ffprobePath = Config.String("TONGUE_FFPROBE").pipe(Config.withDefault(legacyTool("ffprobe")));

export interface ToolResult {
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs a tool to completion; a non-zero exit is a ToolFailure carrying the end of its stderr. */
export const runTool = Effect.fn("runTool")(function* (tool: string, args: ReadonlyArray<string>, options: { readonly cwd?: string } = {}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const name = tool.split("/").pop() ?? tool;
  const handle = yield* spawner.spawn(ChildProcess.make(tool, [...args], { cwd: options.cwd })).pipe(
    Effect.mapError((e) => new ToolFailure({ tool: name, exitCode: -1, message: `${name} could not start: ${e.message}. Is it installed?` })),
  );
  const text = (s: typeof handle.stdout) => s.pipe(Stream.decodeText(), Stream.mkString);
  const [stdout, stderr, exitCode] = yield* Effect.all([text(handle.stdout), text(handle.stderr), handle.exitCode], { concurrency: "unbounded" }).pipe(
    Effect.mapError((e) => new ToolFailure({ tool: name, exitCode: -1, message: e.message })),
  );
  if (exitCode !== 0) return yield* new ToolFailure({ tool: name, exitCode, message: `${name} failed: ${stderr.trim().split("\n").slice(-6).join(" | ") || `exit ${exitCode}`}` });
  return { stdout, stderr };
}, Effect.scoped);

/** Runs a tool and returns its stdout as bytes (decoded media). */
export const runToolBytes = (tool: string, args: ReadonlyArray<string>): Effect.Effect<Uint8Array, ToolFailure> => {
  const name = tool.split("/").pop() ?? tool;
  return Effect.acquireUseRelease(
    Effect.try({
      try: () => Bun.spawn([tool, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" }),
      catch: (e) => new ToolFailure({ tool: name, exitCode: -1, message: `${name} could not start: ${messageOf(e)}. Is it installed?` }),
    }),
    (proc) => Effect.tryPromise({
      try: async () => {
        const [out, err, code] = await Promise.all([new Response(proc.stdout).arrayBuffer(), new Response(proc.stderr).text(), proc.exited]);
        return { out: new Uint8Array(out), err, code };
      },
      catch: (e) => new ToolFailure({ tool: name, exitCode: -1, message: messageOf(e) }),
    }).pipe(Effect.flatMap(({ out, err, code }) =>
      code === 0 ? Effect.succeed(out) : Effect.fail(new ToolFailure({ tool: name, exitCode: code, message: `${name} failed: ${err.trim().split("\n").slice(-6).join(" | ") || `exit ${code}`}` })))),
    (proc) => Effect.sync(() => { if (proc.exitCode === null) proc.kill(); }),
  );
};

/** ffprobe's JSON for a media file: format and streams. */
export const probeJson = Effect.fn("probeJson")(function* (file: string) {
  if (process.env["TONGUE_NATIVE_INPUT"] === "1") {
    const { stdout } = yield* runTool(join(import.meta.dir, "../../.deps/inspect"), [file]);
    const value: unknown = JSON.parse(stdout);
    return value;
  }
  const ffprobe = yield* ffprobePath;
  const { stdout } = yield* runTool(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height,r_frame_rate,nb_frames,duration,pix_fmt,sample_rate,channels:stream_tags=alpha_mode:format=duration", "-of", "json", file]);
  const value: unknown = JSON.parse(stdout);
  return value;
});
