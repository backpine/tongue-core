import * as Atom from "effect/reactivity/Atom";
import { applyEdits } from "../src/edits.ts";
import type { Edit } from "../src/edits.ts";
import { parseScene } from "../src/scene.ts";
import type { Layer, Scene } from "../src/scene.ts";
import { firstPreset } from "./presets.ts";

export type OpenScene = {
  readonly title: string;
  readonly scene: Scene;
  readonly presetId?: string;
  readonly files?: ReadonlyMap<string, File>;
  readonly scenePath?: string;
};
type Snapshot = {
  readonly scene: Scene;
  readonly hidden: ReadonlySet<string>;
  readonly files: ReadonlyMap<string, File>;
};
type History = {
  readonly label: OpenScene;
  readonly present: Snapshot;
  readonly past: readonly Snapshot[];
  readonly future: readonly Snapshot[];
  readonly group?: string;
};
type Drag = { readonly id: string; readonly x: number; readonly y: number };
export type EditorAction =
  | { type: "open"; document: OpenScene }
  | { type: "edits"; edits: readonly Edit[]; select?: string | null; file?: readonly [string, File]; group?: string }
  | { type: "visibility"; id: string }
  | { type: "background"; color: string }
  | { type: "undo" | "redo" | "settle" };

function start(document: OpenScene): History {
  return {
    label: document,
    present: { scene: document.scene, hidden: new Set(), files: document.files ?? new Map() },
    past: [], future: [],
  };
}

const state = <T>(value: T) => Atom.keepAlive(Atom.make(value));
const historyAtom = state(start({ ...firstPreset, presetId: firstPreset.id }));
export const selectionAtom = state<string | null>("headline");
export const zoomAtom = state<number | null>(null);
export const dragAtom = state<Drag | null>(null);
export const noticeAtom = state<string | null>(null);

export const undoableAtom = Atom.make((get) => get(historyAtom).past.length > 0);
export const redoableAtom = Atom.make((get) => get(historyAtom).future.length > 0);
export const labelAtom = Atom.make((get) => get(historyAtom).label);
const snapshotAtom = Atom.make((get) => get(historyAtom).present);
export const sceneAtom = Atom.make((get) => get(snapshotAtom).scene);
export const filesAtom = Atom.make((get) => get(snapshotAtom).files);
export const hiddenAtom = Atom.make((get) => get(snapshotAtom).hidden);
export type AssetPaths = { readonly images: readonly string[]; readonly fonts: ReadonlyArray<readonly [string, string]> };
export const assetPathsAtom = Atom.make((get): AssetPaths => {
  const scene = get(sceneAtom);
  return {
    images: [...new Set(scene.layers.flatMap((layer) => layer.type === "image" ? [layer.src] : []))].sort(),
    fonts: Object.entries(scene.fonts ?? {}).sort(([a], [b]) => a.localeCompare(b)),
  };
}).pipe(Atom.withEquality<AssetPaths>((first, second) =>
  first.images.length === second.images.length && first.images.every((path, index) => path === second.images[index]) &&
  first.fonts.length === second.fonts.length && first.fonts.every(([name, path], index) =>
    name === second.fonts[index]?.[0] && path === second.fonts[index]?.[1]),
));
export const selectedLayerAtom = Atom.make((get) => {
  const id = get(selectionAtom);
  const layer = get(sceneAtom).layers.find((item) => item.id === id);
  const drag = get(dragAtom);
  return layer && drag?.id === layer.id ? { ...layer, x: drag.x, y: drag.y } : layer;
});
export const previewAtom = Atom.make((get): Scene => {
  const scene = get(sceneAtom);
  const hidden = get(hiddenAtom);
  const drag = get(dragAtom);
  if (!drag && !hidden.size) return scene;
  const layers = scene.layers.filter((layer) => !hidden.has(layer.id)).map((layer) =>
    layer.id === drag?.id ? { ...layer, x: drag.x, y: drag.y } : layer);
  return { ...scene, layers };
});

function reduce(history: History, action: Exclude<EditorAction, { type: "open" }>): History {
  const { present, past, future } = history;
  if (action.type === "settle") return history.group ? { ...history, group: undefined } : history;
  if (action.type === "undo") {
    const previous = past.at(-1);
    return previous ? { ...history, group: undefined, present: previous, past: past.slice(0, -1), future: [present, ...future] } : history;
  }
  if (action.type === "redo") {
    const next = future[0];
    return next ? { ...history, group: undefined, present: next, past: [...past, present], future: future.slice(1) } : history;
  }
  let updated = present;
  switch (action.type) {
    case "edits": {
      const scene = applyEdits(present.scene, action.edits);
      const files = action.file ? new Map([...present.files, action.file]) : present.files;
      const hidden = new Set(scene.layers.filter((layer) => present.hidden.has(layer.id)).map((layer) => layer.id));
      updated = { scene, files, hidden };
      break;
    }
    case "visibility": {
      const hidden = new Set(present.hidden);
      if (!hidden.delete(action.id)) hidden.add(action.id);
      updated = { ...present, hidden };
      break;
    }
    case "background":
      updated = { ...present, scene: parseScene({ ...present.scene, background: action.color }) };
      break;
  }
  const group = action.type === "edits" ? action.group : undefined;
  return { ...history, group, present: updated, past: group && group === history.group ? past : [...past.slice(-79), present], future: [] };
}

export const actionAtom = Atom.writable(
  () => null,
  (ctx, action: EditorAction) => {
    try {
      const history = action.type === "open" ? start(action.document) : reduce(ctx.get(historyAtom), action);
      const current = ctx.get(selectionAtom);
      const layers = history.present.scene.layers;
      const desired = action.type === "open"
        ? layers.find((layer) => layer.id === "headline" || layer.id === "title")?.id ?? null
        : action.type === "edits" && action.select !== undefined ? action.select : current;
      ctx.set(historyAtom, history);
      ctx.set(selectionAtom, layers.some((layer) => layer.id === desired) ? desired : null);
      ctx.set(dragAtom, null);
      ctx.set(noticeAtom, null);
      if (action.type === "open") ctx.set(zoomAtom, null);
    } catch (error) {
      ctx.set(noticeAtom, error instanceof Error ? error.message : String(error));
    }
  },
);

export function layerName(layer: Layer): string {
  return layer.id.replace(/[-_]+/g, " ").replace(/^./, (first) => first.toUpperCase());
}

export function nextLayerId(scene: Scene, name: string) {
  const ids = new Set(scene.layers.map((layer) => layer.id));
  if (!ids.has(name)) return name;
  let index = 2;
  while (ids.has(`${name}-${index}`)) index++;
  return `${name}-${index}`;
}

