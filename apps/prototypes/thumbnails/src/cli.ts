#!/usr/bin/env bun
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Console, Effect, Schema } from "effect";
import { CliError, CliOutput, Command, Flag } from "effect/cli";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { version } from "../package.json";
import { pathArg, root, task } from "./cli-shared.ts";
import { selectLayers } from "./edits.ts";
import { layers } from "./layer-commands.ts";
import { checkAssets, createRenderer, formatFor, resizeRender, writeImage } from "./render.ts";
import { Color, Dimension, Name, Positive } from "./scene.ts";
import type { Scene } from "./scene.ts";
import { createScene, readScene } from "./scene-file.ts";

const starter: Scene["layers"] = [
  { type: "rect", id: "accent", x: 76, y: 492, width: 262, height: 19, fill: "#f2be53" },
  { type: "text", id: "title", x: 76, y: 145, text: "Make it\nread.", family: "sans-serif", size: 156, leading: 145, fill: "#ffffff" },
];

const init = Command.make("init", {
  path: pathArg,
  width: Flag.Int("width").pipe(Flag.withSchema(Dimension), Flag.withDefault(1280)),
  height: Flag.Int("height").pipe(Flag.withSchema(Dimension), Flag.withDefault(720)),
  background: Flag.String("background").pipe(Flag.withSchema(Color), Flag.withDefault("#131622")),
  blank: Flag.Boolean("blank").pipe(Flag.withDefault(false)),
}, ({ path, width, height, background, blank }) => task(async () => {
  const initialLayers = blank || width !== 1280 || height !== 720 ? [] : starter;
  await createScene(path, { version: 1, width, height, background, layers: initialLayers });
  return { message: path, path, width, height };
})).pipe(Command.withDescription("Create a thumbnail scene"));

const check = Command.make("check", { path: pathArg }, ({ path }) => task(async () => {
  const { scene, base } = await readScene(path);
  await checkAssets(scene, base);
  return { message: `${scene.width} × ${scene.height} · ${scene.layers.length} layers · assets found`,
    width: scene.width, height: scene.height, layerCount: scene.layers.length };
})).pipe(Command.withDescription("Validate a scene and check local asset paths"));

const out = Flag.String("out").pipe(Flag.withAlias("o"), Flag.withDescription("Output PNG, JPEG, or WebP file"));
const engine = Flag.Literals("engine", ["native-canvas", "browser-canvas", "html"]).pipe(Flag.withDefault("native-canvas"));
const ids = (name: string) => Flag.String(name).pipe(Flag.withSchema(Name), Flag.atLeast(0));
const renderFlags = {
  path: pathArg, engine, only: ids("only"), hide: ids("hide"), transparent: Flag.Boolean("transparent").pipe(Flag.withDefault(false)),
  scale: Flag.Finite("scale").pipe(Flag.withSchema(Positive.check(Schema.isLessThanOrEqualTo(1))), Flag.withDefault(1)),
};

type RenderOptions = {
  path: string;
  engine: "native-canvas" | "browser-canvas" | "html";
  only: readonly string[];
  hide: readonly string[];
  transparent: boolean;
  scale: number;
};

async function exportImage(options: RenderOptions, output: string) {
  const { scene: source, base } = await readScene(options.path);
  const scene = selectLayers(source, options.only, options.hide, options.transparent);
  const format = formatFor(output);
  const renderer = createRenderer();
  const width = Math.max(1, Math.round(scene.width * options.scale));
  const height = Math.max(1, Math.round(scene.height * options.scale));
  try {
    const scaled = width !== scene.width || height !== scene.height;
    const image = await renderer.render(scene, base, options.engine, scaled ? "png" : format);
    await writeImage(output, scaled ? await resizeRender(image, width, height, format) : image);
  } finally {
    await renderer.close();
  }
  return { message: `${output} · ${width} × ${height} · ${options.engine}`,
    path: output, width, height, engine: options.engine, layers: scene.layers.map((layer) => layer.id) };
}

const render = Command.make("render", { ...renderFlags, output: out }, (options) =>
  task(() => exportImage(options, options.output)),
).pipe(Command.withDescription("Render all or selected layers to an image file"));

const view = Command.make("view", { ...renderFlags, output: out.pipe(Flag.optional) }, (options) =>
  task(() => exportImage(options, options.output._tag === "Some" ? options.output.value : join(tmpdir(), `thumb-${crypto.randomUUID()}.png`))),
).pipe(Command.withDescription("Produce a preview image for critique, optionally isolating layers"));

const app = root.pipe(Command.withSubcommands([init, check, layers, view, render]));
const args = process.argv.slice(2);
const json = args.includes("--json");
const quietHelp = CliOutput.layer({ ...CliOutput.defaultFormatter(), formatHelpDoc: () => "" });
const program = Command.runWith(app, { version, renderErrors: !json })(args).pipe(
  Effect.catch((error) => {
    if (CliError.isCliError(error)) {
      const errors = error._tag === "ShowHelp" ? error.errors : [error];
      if (!errors.length) return Effect.void;
      process.exitCode = 64;
      return json ? Console.error(JSON.stringify({ ok: false, error: { tag: "UsageError", message: errors.map((item) => item.message).join("\n") } })) : Effect.void;
    }
    process.exitCode = 1;
    return Console.error(json ? JSON.stringify({ ok: false, error }) : `thumb: ${error.message}`);
  }),
  (effect) => json ? effect.pipe(Effect.provide(quietHelp)) : effect,
  Effect.provide(BunServices.layer),
);
BunRuntime.runMain(program);
