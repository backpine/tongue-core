import { samples } from "../examples/scenes.ts";
import { recipes } from "../examples/revision/recipes.ts";
import { applyEdits } from "../src/edits.ts";
import type { Scene } from "../src/scene.ts";

export type Preset = { id: string; title: string; scene: Scene };

function original(id: string): Preset {
  const sample = samples.find((entry) => entry.id === id);
  if (!sample) throw new Error(`Unknown thumbnail fixture: ${id}`);
  return sample;
}

function revision(id: string): Preset {
  const entry = recipes.find((item) => item.id === id);
  if (!entry) throw new Error(`Unknown thumbnail revision: ${id}`);
  const { width, height, background, title, draft, refine } = entry;
  const scene = applyEdits({ version: 1, width, height, background, layers: [] }, [...draft, ...refine]);
  return { id, title, scene };
}

export const firstPreset = original("stop-buying-gear");
export const presets = [
  firstPreset,
  revision("one-more-mile"),
  revision("the-first-boil"),
  revision("blue-hour"),
  revision("gravity-well"),
  original("render-faster"),
];
