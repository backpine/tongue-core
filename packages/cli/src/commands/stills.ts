import { join } from "node:path";
import { openFilm, renderSheet, renderStills } from "@tongue-core/sdk";
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { filmArgument, propsFlag, sceneFlag } from "../arguments.ts";
import { every, parseFrame, spread } from "../points.ts";
import { report } from "../root.ts";
import { invalidArgument } from "../invalid.ts";
import { sceneOptions } from "../scene.ts";

export const stills = Command.make("stills", {
  film: filmArgument,
  at: Argument.String("at").pipe(Argument.withDescription("Frames to draw: 90, 3s, 50%, end, a clip (site) or a point in one (site+30) (default: 8 across the film)"), Argument.variadic()),
  every: Flag.Int("every").pipe(Flag.withSchema(Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)))), Flag.withDescription("Draw every n-th frame instead"), Flag.optional),
  scale: Flag.Finite("scale").pipe(Flag.withDescription("Of the film's size"), Flag.withDefault(0.5)),
  out: Flag.String("out").pipe(Flag.withDescription("Folder for the PNGs (default: out/stills)"), Flag.optional),
  sheet: Flag.Boolean("sheet").pipe(Flag.withDescription("Also tile them into one labelled sheet.png"), Flag.withDefault(false)),
  columns: Flag.Int("columns").pipe(Flag.withDescription("Sheet columns"), Flag.withDefault(4)),
  scene: sceneFlag,
  props: propsFlag,
}, Effect.fn("stills")(function* ({ film, at, every: step, scale, out, sheet, columns, scene, props }) {
  const opened = yield* openFilm(film, yield* sceneOptions(scene, props));
  const { plan } = opened;
  const asked = Option.isSome(step)
    ? every(plan.length, step.value)
    : at.length > 0
      ? yield* Effect.try({ try: () => at.map((a) => parseFrame(a, plan)), catch: invalidArgument })
      : spread(plan.length, 8);
  const frames = [...new Set(asked)];
  const outDir = Option.getOrElse(out, () => join(opened.project.outDir, Option.match(scene, { onNone: () => "stills", onSome: (id) => `stills-${id}` })));
  const options = { frames, scale, outDir };
  if (sheet || (at.length === 0 && Option.isNone(step))) {
    const result = yield* renderSheet(opened, { ...options, columns });
    yield* report({ stills: result.stills, sheet: result.sheet }, `${result.stills.length} frame(s) → ${result.sheet}`);
  } else {
    const result = yield* renderStills(opened, options);
    yield* report({ stills: result }, result.map((s) => `${s.frame} → ${s.path}`).join("\n"));
  }
})).pipe(
  Command.withDescription("Draw frames as PNGs: to look at a film (or one scene of a project) without rendering it. With no frames, a sheet of 8."),
);
