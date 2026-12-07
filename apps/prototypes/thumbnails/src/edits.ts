import { Schema } from "effect";
import { Finite, ImageChanges, Layer, Name, RectChanges, TextChanges, parseScene, strict } from "./scene.ts";
import type { Scene } from "./scene.ts";

const Position = Schema.Struct({ x: Finite, y: Finite });
export const Edit = Schema.Union([
  Schema.Struct({ op: Schema.Literal("add"), layer: Layer }),
  Schema.Struct({ op: Schema.Literal("font"), family: Name, src: Name }),
  Schema.Struct({ op: Schema.Literal("setText"), id: Name, changes: TextChanges }),
  Schema.Struct({ op: Schema.Literal("setImage"), id: Name, changes: ImageChanges }),
  Schema.Struct({ op: Schema.Literal("setRect"), id: Name, changes: RectChanges }),
  Schema.Struct({ op: Schema.Literal("move"), id: Name, to: Position }),
  Schema.Struct({ op: Schema.Literal("nudge"), id: Name, by: Position }),
  Schema.Struct({ op: Schema.Literal("remove"), id: Name }),
  Schema.Struct({ op: Schema.Literal("order"), id: Name, position: Schema.Literals(["above", "below"]), anchor: Name }),
  Schema.Struct({ op: Schema.Literal("order"), id: Name, position: Schema.Literals(["front", "back"]) }),
]);
export type Edit = typeof Edit.Type;
export const decodeEdit = Schema.decodeUnknownSync(Edit, strict);
export const decodeBatch = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Edit).check(Schema.isMinLength(1))), strict,
);

export function layerIndex(scene: Scene, id: string) {
  const index = scene.layers.findIndex((layer) => layer.id === id);
  if (index < 0) throw new Error(`Unknown layer: ${id}`);
  return index;
}

function applyEdit(scene: Scene, edit: Edit): Scene {
  if (edit.op === "add") {
    if (scene.layers.some((layer) => layer.id === edit.layer.id)) throw new Error(`Duplicate layer id: ${edit.layer.id}`);
    return { ...scene, layers: [...scene.layers, edit.layer] };
  }
  if (edit.op === "font") {
    return { ...scene, fonts: { ...scene.fonts, [edit.family]: edit.src } };
  }

  const layers = [...scene.layers];
  const index = layerIndex(scene, edit.id);
  const layer = layers[index];
  if (!layer) throw new Error(`Unknown layer: ${edit.id}`);
  switch (edit.op) {
    case "setText":
      if (layer.type !== "text") throw new Error(`${layer.id} is ${layer.type}, expected text`);
      layers[index] = { ...layer, ...edit.changes };
      break;
    case "setImage":
      if (layer.type !== "image") throw new Error(`${layer.id} is ${layer.type}, expected image`);
      layers[index] = { ...layer, ...edit.changes };
      break;
    case "setRect":
      if (layer.type !== "rect") throw new Error(`${layer.id} is ${layer.type}, expected rect`);
      layers[index] = { ...layer, ...edit.changes };
      break;
    case "move":
      layers[index] = { ...layer, ...edit.to };
      break;
    case "nudge":
      layers[index] = { ...layer, x: layer.x + edit.by.x, y: layer.y + edit.by.y };
      break;
    case "remove":
      layers.splice(index, 1);
      break;
    case "order": {
      layers.splice(index, 1);
      if ("anchor" in edit) {
        const at = layerIndex({ ...scene, layers }, edit.anchor);
        layers.splice(at + (edit.position === "above" ? 1 : 0), 0, layer);
      } else {
        layers.splice(edit.position === "front" ? layers.length : 0, 0, layer);
      }
      break;
    }
  }
  return { ...scene, layers };
}

export function applyEdits(scene: Scene, edits: readonly Edit[]): Scene {
  let next = scene;
  for (const [i, edit] of edits.entries()) {
    try {
      next = parseScene(applyEdit(next, edit));
    } catch (error) {
      throw new Error(`Edit ${i + 1} (${edit.op}): ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }
  return next;
}

export function selectLayers(scene: Scene, only: readonly string[], hide: readonly string[], transparent: boolean): Scene {
  for (const id of [...only, ...hide]) layerIndex(scene, id);
  const includes = new Set(only);
  const excludes = new Set(hide);
  const { background, ...rest } = scene;
  const layers = scene.layers.filter((layer) => (!includes.size || includes.has(layer.id)) && !excludes.has(layer.id));
  return transparent ? { ...rest, layers } : { ...scene, layers };
}
