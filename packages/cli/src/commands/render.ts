import { basename, extname, join } from "node:path";
import { ENCODER_NAMES, openFilm, RASTER_NAMES, renderVideo, type EncoderName, type RasterName } from "@tongue-core/sdk";
import { Config, Effect, Option, Schema } from "effect";
import { Command, Flag } from "effect/cli";
import { filmArgument, propsFlag, sceneFlag } from "../arguments.ts";
import { clipRange, parsePoint } from "../points.ts";
import { report, wantsJson } from "../root.ts";
import { invalidArgument } from "../invalid.ts";
import { sceneOptions } from "../scene.ts";

const rasters: ReadonlyArray<"auto" | RasterName> = ["auto", ...RASTER_NAMES];
const encoders: ReadonlyArray<"auto" | EncoderName> = ["auto", ...ENCODER_NAMES];

export const render = Command.make("render", {
  film: filmArgument,
  out: Flag.String("out").pipe(Flag.withDescription("The MP4 to write (default: out/<film>.mp4)"), Flag.optional),
  scale: Flag.Finite("scale").pipe(Flag.withDescription("Of the film's size"), Flag.withDefault(1)),
  clip: Flag.String("clip").pipe(Flag.withDescription("Render one clip's frames, by id"), Flag.optional),
  scene: sceneFlag,
  props: propsFlag,
  from: Flag.String("from").pipe(Flag.withDescription("Start: a frame, 3s, 50% or a clip (site, site+30)"), Flag.optional),
  to: Flag.String("to").pipe(Flag.withDescription("End (exclusive): a frame, 3s, 50%, a clip or end"), Flag.optional),
  raster: Flag.Literals("raster", rasters).pipe(
    Flag.withDescription("Who draws (env TONGUE_RASTER)"),
    Flag.withFallbackConfig(Config.schema(Schema.Literals(rasters), "TONGUE_RASTER")),
    Flag.withDefault("auto"),
  ),
  encoder: Flag.Literals("encoder", encoders).pipe(Flag.withDescription("Who encodes (auto: the first that works on this machine)"), Flag.withDefault("auto")),
  workers: Flag.Int("workers").pipe(Flag.withSchema(Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)))), Flag.withDescription("Render processes (default: one per physical core)"), Flag.optional),
  crf: Flag.Int("crf").pipe(Flag.withDescription("x264 quality: lower is better and bigger (default 14)"), Flag.optional),
  preset: Flag.String("preset").pipe(Flag.withDescription("x264 preset (default veryfast)"), Flag.optional),
  qp: Flag.Int("qp").pipe(Flag.withDescription("Hardware encoders' constant QP (default 18 HEVC, 16 H.264)"), Flag.optional),
}, Effect.fn("render")(function* (flags) {
  const opened = yield* openFilm(flags.film, yield* sceneOptions(flags.scene, flags.props));
  const { plan, project } = opened;
  const point = (v: Option.Option<string>, fallback: number) =>
    Option.isSome(v) ? Effect.try({ try: () => parsePoint(v.value, plan), catch: invalidArgument }) : Effect.succeed(fallback);
  const clip = yield* Option.match(flags.clip, {
    onNone: () => Effect.succeed({ from: 0, to: plan.length }),
    onSome: (id) => Effect.try({ try: () => clipRange(id, plan), catch: invalidArgument }),
  });
  const from = yield* point(flags.from, clip.from);
  const to = yield* point(flags.to, clip.to);
  const name = project.kind === "project" ? basename(project.root) : basename(project.film, extname(project.film));
  const out = Option.getOrElse(flags.out, () => join(project.outDir, `${Option.match(flags.scene, { onNone: () => name, onSome: (id) => `${name}-${id}` })}.mp4`));
  const json = yield* wantsJson;
  const tty = process.stderr.isTTY === true;
  const label = Option.match(flags.scene, { onNone: () => name, onSome: (id) => `${name} (scene ${id})` });
  const result = yield* renderVideo(opened, {
    out, scale: flags.scale, from, to, raster: flags.raster, encoder: flags.encoder,
    workers: Option.getOrUndefined(flags.workers),
    settings: {
      ...Option.match(flags.crf, { onNone: () => ({}), onSome: (crf) => ({ crf }) }),
      ...Option.match(flags.preset, { onNone: () => ({}), onSome: (preset) => ({ preset }) }),
      ...Option.match(flags.qp, { onNone: () => ({}), onSome: (qp) => ({ qp }) }),
    },
    // Printed once the request is checked and the raster and encoder are chosen.
    onStart: json ? undefined : ({ frames }) => process.stderr.write(`Rendering ${frames} frames of ${label}…\n`),
    onProgress: json ? undefined : ({ frames, total, fps }) => {
      const line = `  ${frames}/${total} frames · ${fps.toFixed(1)} fps`;
      process.stderr.write(tty ? `\r${line}   ` : `${line}\n`);
    },
  });
  if (!json && tty) process.stderr.write("\n");
  yield* report(result, [
    `${result.out}`,
    `  ${result.width}×${result.height} · ${result.frames} frames · ${result.duration.toFixed(2)} s`,
    `  ${result.seconds.toFixed(1)} s to render (${result.fps.toFixed(1)} fps) · ${result.raster} raster · ${result.encoder} · ${result.workers} worker${result.workers === 1 ? "" : "s"}`,
  ].join("\n"));
})).pipe(
  Command.withDescription("Render the film (or a range of it, or one scene of a project) to an MP4 with its sound."),
);
