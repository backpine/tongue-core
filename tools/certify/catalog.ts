// Source modules are bundled verbatim, including assets. No network or clock reads during a frame.
import { readFileSync } from "node:fs";
import type { Definition } from "./bundle.ts";

const source = (name: string) => readFileSync(import.meta.dir + "/studios/" + name);
export const catalog: ReadonlyArray<Definition> = [
  { id: "clock", features: ["time", "motion"], width: 320, height: 180, frames: 30, fps: 30, files: { "film.tsx": source("clock.tsx") } },
];
