import { rendererFlags, withRenderer } from "../renderer.ts";
import { everyFrames, openFilm, parseFrame, renderSheet, renderStills, spreadFrames } from "@tongue-core/sdk";
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { filmArgument, openOptions, propsFlag, sceneFlag, sourceFlag } from "../arguments.ts";
import { report } from "../root.ts";

export const stills = Command.make("stills", { ...rendererFlags,
  film: filmArgument,
  at: Argument.String("at").pipe(Argument.withDescription("Frames to draw: 90, 3s, 50%, end, a clip (site) or a point in one (site+30) (default: 8 across the film)"), Argument.variadic()),
  every: Flag.Int("every").pipe(Flag.withSchema(Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)))), Flag.withDescription("Draw every n-th frame instead"), Flag.optional),
  scale: Flag.Finite("scale").pipe(Flag.withDescription("Of the film's size"), Flag.withDefault(0.5)),
  out: Flag.String("out").pipe(Flag.withDescription("Folder for the PNGs (default: out/stills)"), Flag.optional),
  sheet: Flag.Boolean("sheet").pipe(Flag.withDescription("Also tile them into one labelled sheet.png"), Flag.withDefault(false)),
  columns: Flag.Int("columns").pipe(Flag.withDescription("Sheet columns"), Flag.withDefault(4)),
  scene: sceneFlag,
  props: propsFlag,
  source: sourceFlag,
}, Effect.fn("stills")(function* (flags) {
  const opened = yield* openFilm(flags.film, yield* openOptions(flags));
  const { plan } = opened;
  const asked = Option.isSome(flags.every)
    ? everyFrames(plan.length, flags.every.value)
    : flags.at.length > 0
      ? yield* Effect.forEach(flags.at, (at) => parseFrame(plan, at))
      : spreadFrames(plan.length, 8);
  const options = {
    frames: [...new Set(asked)], scale: flags.scale,
    ...Option.match(flags.out, { onNone: () => ({}), onSome: (outDir) => ({ outDir }) }),
  };
  if (flags.sheet || (flags.at.length === 0 && Option.isNone(flags.every))) {
    const result = yield* renderSheet(opened, { ...options, columns: flags.columns });
    yield* report({ stills: result.stills, sheet: result.sheet }, `${result.stills.length} frame(s) → ${result.sheet}`);
  } else {
    const result = yield* renderStills(opened, options);
    yield* report({ stills: result }, result.map((s) => `${s.frame} → ${s.path}`).join("\n"));
  }
}, withRenderer)).pipe(
  Command.withDescription("Draw frames as PNGs: to look at a film (or one scene of a project, or a build) without rendering it. With no frames, a sheet of 8."),
);
