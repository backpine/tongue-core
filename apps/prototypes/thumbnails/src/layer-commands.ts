import { Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { dryRunFlag, idArg, pathArg, task } from "./cli-shared.ts";
import { applyEdits, decodeBatch, decodeEdit, layerIndex } from "./edits.ts";
import type { Edit } from "./edits.ts";
import { Align, Blend, Color, Extent, Finite, Fit, ImageChanges, Name, Nonnegative, Positive, RectChanges, TextChanges, Unit, strict } from "./scene.ts";
import type { Scene } from "./scene.ts";
import { editScene, readScene, sceneRelativeAsset } from "./scene-file.ts";

const sceneArg = { path: pathArg };
const target = { ...sceneArg, id: idArg };
const many = { ...sceneArg, ids: idArg.pipe(Argument.atLeast(1)) };
const mutation = { dryRun: dryRunFlag };
const x = Flag.Finite("x").pipe(Flag.withSchema(Finite));
const y = Flag.Finite("y").pipe(Flag.withSchema(Finite));
const width = Flag.Finite("width").pipe(Flag.withSchema(Extent));
const height = Flag.Finite("height").pipe(Flag.withSchema(Extent));
const fill = Flag.String("fill").pipe(Flag.withSchema(Color));
const size = Flag.Finite("size").pipe(Flag.withSchema(Positive));
const radius = Flag.Finite("radius").pipe(Flag.withSchema(Nonnegative), Flag.optional);
const text = Flag.String("text");
const family = Flag.String("font").pipe(Flag.withSchema(Name));
const fontFile = Flag.String("font-file").pipe(Flag.withSchema(Name), Flag.optional);
const src = Flag.String("src").pipe(Flag.withSchema(Name));
const shape = { radius };
const style = {
  rotate: Flag.Finite("rotate").pipe(Flag.withSchema(Finite), Flag.optional),
  opacity: Flag.Finite("opacity").pipe(Flag.withSchema(Unit), Flag.optional),
  blend: Flag.Literals("blend", Blend.literals).pipe(Flag.optional),
};
const textStyle = {
  align: Flag.Literals("align", Align.literals).pipe(Flag.optional),
  leading: Flag.Finite("leading").pipe(Flag.withSchema(Positive), Flag.optional),
  tracking: Flag.Finite("tracking").pipe(Flag.withSchema(Finite), Flag.optional),
};
const imageStyle = {
  fit: Flag.Literals("fit", Fit.literals).pipe(Flag.optional),
  blur: Flag.Finite("blur").pipe(Flag.withSchema(Nonnegative), Flag.optional),
  grayscale: Flag.Finite("grayscale").pipe(Flag.withSchema(Unit), Flag.optional),
  saturate: Flag.Finite("saturate").pipe(Flag.withSchema(Nonnegative), Flag.optional),
};
const addArguments = { ...target, ...mutation, x: x.pipe(Flag.withDefault(0)), y: y.pipe(Flag.withDefault(0)), ...style };

function present(flags: Record<string, { readonly _tag: "None" } | { readonly _tag: "Some"; readonly value: unknown }>) {
  const entries = Object.entries(flags).flatMap(([key, flag]): [string, unknown][] =>
    flag._tag === "Some" ? [[key, flag.value]] : []);
  return Object.fromEntries<unknown>(entries);
}

function getLayer(scene: Scene, id: string) {
  const layer = scene.layers[layerIndex(scene, id)];
  if (!layer) throw new Error(`Unknown layer: ${id}`);
  return layer;
}

async function commit(path: string, dryRun: boolean, getEdits: (scene: Scene) => readonly Edit[]) {
  let edits: readonly Edit[] = [];
  const scene = await editScene(path, (current) => {
    edits = getEdits(current);
    return applyEdits(current, edits);
  }, dryRun);
  const summary = `${dryRun ? "Would apply" : "Applied"} ${edits.length} edit(s) · ${path}`;
  return {
    message: dryRun ? `${summary}\n${JSON.stringify(edits, null, 2)}` : summary,
    path, dryRun, edits, ...(dryRun ? { scene } : {}),
  };
}

const list = Command.make("list", sceneArg, ({ path }) => task(async () => {
  const { scene } = await readScene(path);
  const layers = scene.layers.map((layer, index) => ({ index, layer })).reverse();
  const rows = layers.map(({ index, layer }) => {
    const detail = layer.type === "text" ? JSON.stringify(layer.text) : layer.type === "image" ? layer.src : `${layer.width}×${layer.height}`;
    return `${index}  ${layer.id}  ${layer.type}  ${layer.x},${layer.y}  ${detail}`;
  });
  return { message: rows.length ? ["Front → back", ...rows].join("\n") : "No layers", layers };
})).pipe(Command.withDescription("List the layer stack from front to back"));

const show = Command.make("show", target, ({ path, id }) => task(async () => {
  const layer = getLayer((await readScene(path)).scene, id);
  return { message: JSON.stringify(layer, null, 2), layer };
})).pipe(Command.withDescription("Inspect a layer by ID"));

const addText = Command.make("text", {
  ...addArguments, ...textStyle, text, fontFile,
  family: family.pipe(Flag.withDefault("sans-serif")),
  size: size.pipe(Flag.withDefault(96)), fill: fill.pipe(Flag.withDefault("#ffffff")),
}, ({ path, dryRun, id, x, y, text, size, fill, family, fontFile, ...flags }) => task(() =>
  commit(path, dryRun, () => [
    ...(fontFile._tag === "Some" ? [decodeEdit({ op: "font", family, src: sceneRelativeAsset(path, fontFile.value) })] : []),
    decodeEdit({ op: "add", layer: { ...present(flags), type: "text", id, x, y, text, family, size, fill } }),
  ]),
)).pipe(Command.withDescription("Append an editable text layer"));

const addImage = Command.make("image", {
  ...addArguments, ...shape, ...imageStyle, src, width: width.pipe(Flag.optional), height: height.pipe(Flag.optional),
}, ({ path, dryRun, id, x, y, src, width, height, ...flags }) => task(() =>
  commit(path, dryRun, (scene) => [decodeEdit({ op: "add", layer: {
    ...present(flags), type: "image", id, x, y, src: sceneRelativeAsset(path, src),
    width: width._tag === "Some" ? width.value : scene.width,
    height: height._tag === "Some" ? height.value : scene.height,
  } })]),
)).pipe(Command.withDescription("Append a local image layer"));

const addRect = Command.make("rect", { ...addArguments, ...shape, width, height, fill },
  ({ path, dryRun, id, x, y, width, height, fill, ...flags }) => task(() =>
    commit(path, dryRun, () => [decodeEdit({ op: "add", layer: {
      ...present(flags), type: "rect", id, x, y, width, height, fill,
    } })]),
  )).pipe(Command.withDescription("Append a solid rectangle or rounded shape"));

const add = Command.make("add").pipe(Command.withSubcommands([addText, addImage, addRect]), Command.withDescription("Append a layer by type"));

const textChanges = Schema.decodeUnknownSync(TextChanges, strict);
const imageChanges = Schema.decodeUnknownSync(ImageChanges, strict);
const rectChanges = Schema.decodeUnknownSync(RectChanges, strict);

const set = Command.make("set", {
  ...many, ...mutation, ...style, ...textStyle, ...imageStyle, ...shape,
  width: width.pipe(Flag.optional), height: height.pipe(Flag.optional), fill: fill.pipe(Flag.optional),
  size: size.pipe(Flag.optional), text: text.pipe(Flag.optional), family: family.pipe(Flag.optional), src: src.pipe(Flag.optional),
}, ({ path, dryRun, ids, src, ...flags }) => task(() => {
  const changes = { ...present(flags), ...(src._tag === "Some" ? { src: sceneRelativeAsset(path, src.value) } : {}) };
  if (!Object.keys(changes).length) throw new Error("Provide at least one property to set");
  return commit(path, dryRun, (scene) => ids.map((id): Edit => {
    const layer = getLayer(scene, id);
    try {
      if (layer.type === "text") return { op: "setText", id, changes: textChanges(changes) };
      if (layer.type === "image") return { op: "setImage", id, changes: imageChanges(changes) };
      return { op: "setRect", id, changes: rectChanges(changes) };
    } catch (error) {
      throw new Error(`Invalid properties for ${id} (${layer.type}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }));
})).pipe(Command.withDescription("Set properties on one or more compatible layers"));

const Pair = Schema.TemplateLiteralParser([Schema.FiniteFromString, ",", Schema.FiniteFromString]);
const coordinates = (name: string) => Flag.String(name).pipe(Flag.mapTryCatch(Schema.decodeUnknownSync(Pair), () => "Expected x,y"), Flag.optional);

const move = Command.make("move", { ...many, ...mutation, to: coordinates("to"), by: coordinates("by") },
  ({ path, dryRun, ids, to, by }) => task(() => {
    if (to._tag === by._tag) throw new Error("Provide either --to or --by in x,y form");
    if (to._tag === "Some") {
      const [x, , y] = to.value;
      return commit(path, dryRun, () => ids.map((id) => ({ op: "move", id, to: { x, y } })));
    }
    if (by._tag === "Some") {
      const [x, , y] = by.value;
      return commit(path, dryRun, () => ids.map((id) => ({ op: "nudge", id, by: { x, y } })));
    }
    throw new Error("Provide either --to or --by in x,y form");
  })).pipe(Command.withDescription("Move layers to x,y or shift them by dx,dy"));

const order = Command.make("order", {
  ...target, ...mutation,
  above: Flag.String("above").pipe(Flag.withSchema(Name), Flag.optional),
  below: Flag.String("below").pipe(Flag.withSchema(Name), Flag.optional),
  front: Flag.Boolean("front").pipe(Flag.withDefault(false)), back: Flag.Boolean("back").pipe(Flag.withDefault(false)),
}, ({ path, dryRun, id, above, below, front, back }) => task(() => {
  const candidates: Edit[] = [];
  if (above._tag === "Some") candidates.push({ op: "order", id, position: "above", anchor: above.value });
  if (below._tag === "Some") candidates.push({ op: "order", id, position: "below", anchor: below.value });
  if (front) candidates.push({ op: "order", id, position: "front" });
  if (back) candidates.push({ op: "order", id, position: "back" });
  if (candidates.length !== 1) throw new Error("Choose one of --above, --below, --front, or --back");
  return commit(path, dryRun, () => candidates);
})).pipe(Command.withDescription("Change a layer's stacking order"));

const remove = Command.make("remove", { ...many, ...mutation }, ({ path, dryRun, ids }) =>
  task(() => commit(path, dryRun, () => ids.map((id) => ({ op: "remove", id }))),
)).pipe(Command.withDescription("Remove one or more layers by ID"));

const apply = Command.make("apply", { ...sceneArg, ...mutation, file: Flag.String("file") }, ({ path, dryRun, file }) =>
  task(async () => {
    const edits = decodeBatch(await (file === "-" ? Bun.stdin : Bun.file(file)).text());
    return commit(path, dryRun, () => edits);
  }),
).pipe(Command.withDescription("Apply a JSON batch from --file, or read stdin with --file -"));

export const layers = Command.make("layer").pipe(
  Command.withSubcommands([list, show, add, set, move, order, remove, apply]),
  Command.withDescription("Inspect and edit scene layers"),
);
