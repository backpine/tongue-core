import { rendererFlags, withRenderer } from "../renderer.ts";
import { ENCODER_NAMES, openFilm, outputName, parseRange, RASTER_NAMES, renderVideoEvents, type EncoderName, type RasterName, type RenderEvent } from "@tongue-core/sdk";
import { Config, Console, Effect, Option, Schema, Stream } from "effect";
import { Command, Flag } from "effect/cli";
import { filmArgument, openOptions, propsFlag, sceneFlag, sourceFlag } from "../arguments.ts";
import { report, wantsJson } from "../root.ts";

const rasters: ReadonlyArray<"auto" | RasterName> = ["auto", ...RASTER_NAMES];
const encoders: ReadonlyArray<"auto" | EncoderName> = ["auto", ...ENCODER_NAMES];


/** How a render is going, for people (silent with --json): what it renders, frames as they're
 *  drawn (one line rewritten in a terminal), and sound processing as it runs. */
const progress = (label: string, tty: boolean) => {
  // In a terminal, straight to stderr (Console.error would style it as an error), the frame count
  // rewriting one line; elsewhere, a line per report through Console.
  const say = (text: string) => (tty ? Effect.sync(() => { process.stderr.write(`${text}\n`); }) : Console.error(text));
  const frames = (text: string) => (tty ? Effect.sync(() => { process.stderr.write(`\r${text}   `); }) : Console.error(text));
  let drawing = false;
  const endLine = Effect.sync(() => {
    if (tty && drawing) process.stderr.write("\n");
    drawing = false;
  });
  return (event: RenderEvent): Effect.Effect<void> => {
    switch (event._tag) {
      case "Started": {
        const { frames, workers, budget } = event.start;
        const gib = (mib: number) => `${(mib / 1024).toFixed(1)} GiB`;
        // Fewer workers than cores only because memory is short: say so, it is why this is slower.
        const memory = budget.limit === "memory" && budget.available !== null ? `\n  ${workers} worker${workers === 1 ? "" : "s"}: ${gib(budget.available)} of memory is free, and each needs about ${gib(budget.perWorker)}` : "";
        return say(`Rendering ${frames} frames of ${label}…${memory}`);
      }
      case "Frames":
        return frames(`  ${event.frames}/${event.total} frames · ${event.fps.toFixed(1)} fps`).pipe(Effect.andThen(Effect.sync(() => { drawing = true; })));
      case "Sound":
        return endLine.pipe(Effect.andThen(say(`  sound: ${event.stem} through ${event.processor}, ${event.phase === "progress" ? `${Math.round(event.progress * 100)}%` : event.phase}`)));
      case "Joining":
      case "Done":
        return endLine;
    }
  };
};

function videoOptions(flags: {
  readonly appleH264Quality: Option.Option<"standard" | "maximum">;
  readonly hardwareDecode: boolean; readonly gpuTiming: boolean;
  readonly scale: number; readonly raster: "auto" | RasterName; readonly encoder: "auto" | EncoderName;
  readonly crf: Option.Option<number>; readonly preset: Option.Option<string>; readonly qp: Option.Option<number>;
}) {
  return {
    ...Option.match(flags.appleH264Quality, { onNone: () => ({}), onSome: appleH264Quality => ({ appleH264Quality }) }),
    hardwareDecode: flags.hardwareDecode, gpuTiming: flags.gpuTiming,
    scale: flags.scale, raster: flags.raster, encoder: flags.encoder,
    settings: {
      ...Option.match(flags.crf, { onNone: () => ({}), onSome: (crf) => ({ crf }) }),
      ...Option.match(flags.preset, { onNone: () => ({}), onSome: (preset) => ({ preset }) }),
      ...Option.match(flags.qp, { onNone: () => ({}), onSome: (qp) => ({ qp }) }),
    },
  };
}

export const render = Command.make("render", { ...rendererFlags,
  film: filmArgument,
  out: Flag.String("out").pipe(Flag.withDescription("The MP4 to write (default: out/<film>.mp4)"), Flag.optional),
  scale: Flag.Finite("scale").pipe(Flag.withDescription("Of the film's size"), Flag.withDefault(1)),
  clip: Flag.String("clip").pipe(Flag.withDescription("Render one clip's frames, by id"), Flag.optional),
  scene: sceneFlag,
  props: propsFlag,
  source: sourceFlag,
  from: Flag.String("from").pipe(Flag.withDescription("Start: a frame, 3s, 50% or a clip (site, site+30)"), Flag.optional),
  to: Flag.String("to").pipe(Flag.withDescription("End (exclusive): a frame, 3s, 50%, a clip or end"), Flag.optional),
  raster: Flag.Literals("raster", rasters).pipe(
    Flag.withDescription("Who draws (env TONGUE_RASTER)"),
    Flag.withFallbackConfig(Config.schema(Schema.Literals(rasters), "TONGUE_RASTER")),
    Flag.withDefault("auto"),
  ),
  encoder: Flag.Literals("encoder", encoders).pipe(Flag.withDescription("Who encodes (auto: the first that works on this machine)"), Flag.withDefault("auto")),
  appleH264Quality: Flag.Literals("apple-h264-quality", ["standard", "maximum"]).pipe(
    Flag.withDescription("Apple H.264 delivery quality (standard targets a smaller file, maximum preserves the original default)"), Flag.optional),
  hardwareDecode: Flag.Boolean("hardware-decode").pipe(Flag.withDefault(false), Flag.withDescription("Require hardware video decoding during native import and export")),
  gpuTiming: Flag.Boolean("gpu-timing").pipe(Flag.withDefault(false), Flag.withDescription("Collect device timings when supported")),
  workers: Flag.Int("workers").pipe(Flag.withSchema(Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)))), Flag.withDescription("Render processes (automatically limited by film length, processor and memory)"), Flag.optional),
  crf: Flag.Int("crf").pipe(Flag.withDescription("x264 quality: lower is better and bigger (default 14)"), Flag.optional),
  preset: Flag.String("preset").pipe(Flag.withDescription("x264 preset (default veryfast)"), Flag.optional),
  qp: Flag.Int("qp").pipe(Flag.withDescription("AMD and NVIDIA constant QP (native default 12)"), Flag.optional),
}, Effect.fn("render")(function* (flags) {
  const film = yield* openFilm(flags.film, yield* openOptions(flags));
  const range = yield* parseRange(film.plan, {
    ...Option.match(flags.clip, { onNone: () => ({}), onSome: (clip) => ({ clip }) }),
    ...Option.match(flags.from, { onNone: () => ({}), onSome: (from) => ({ from }) }),
    ...Option.match(flags.to, { onNone: () => ({}), onSome: (to) => ({ to }) }),
  });
  const json = yield* wantsJson;
  const say = json ? () => Effect.void : progress(outputName(film), process.stderr.isTTY === true);
  const last = yield* renderVideoEvents(film, {
    ...range,
    ...Option.match(flags.out, { onNone: () => ({}), onSome: (out) => ({ out }) }),
    ...Option.match(flags.workers, { onNone: () => ({}), onSome: (workers) => ({ workers }) }),
    ...videoOptions(flags),
  }).pipe(Stream.tap(say), Stream.runLast);
  // The stream always ends with Done when the render succeeds.
  if (Option.isNone(last) || last.value._tag !== "Done") return;
  const result = last.value.result;
  const apple = result.profile.device?.appleH264;
  yield* report(result, [
    `${result.out}`,
    `  ${result.width}×${result.height} · ${result.frames} frames · ${result.duration.toFixed(2)} s`,
    `  ${result.seconds.toFixed(1)} s to render (${result.fps.toFixed(1)} fps) · ${result.raster} raster · ${result.encoder} · ${result.workers} worker${result.workers === 1 ? "" : "s"}`,
    ...(apple ? [apple.quality === "standard" ? `  Standard · ${apple.targetBps / 1_000_000} Mbps video target` : "  Maximum · VideoToolbox quality 1.0"] : []),
    ...(result.profile.device?.fallbackReason ? ["  Software selected because " + result.profile.device.fallbackReason] : []),
    ...result.sound.map((s) => `  sound: ${s.stem} through ${s.processor}${s.cached ? " (reused)" : ` (${s.seconds.toFixed(1)} s)`}`),
  ].join("\n"));
}, (program, flags) => withRenderer(program, flags, videoOptions(flags)))).pipe(
  Command.withDescription("Render the film (or a range of it, or one scene of a project) to an MP4 with its sound. A build folder renders too; --source says where its footage is."),
);
