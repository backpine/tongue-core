// One entry per assertion family. The TSX factories must also typecheck in the checkout.
import { readFileSync } from "node:fs";
import type { Definition } from "./bundle.ts";

export const inventory = {
  time: "Verify the binary frame ID and exact presentation times",
  motion: "Compare transformed edges and endpoints with the CPU reference",
  layout: "Compare wrapping, bounds, gaps and occlusion in the full image",
  text: "Compare glyph coverage and placement against the pinned Inter build",
  shapes: "Compare stroke, ramp, fill and edge samples",
  composite: "Compare overlap regions on all frames for each blend and mask",
  effects: "Compare effect spread and changing filter values",
  image: "Compare footprint and aspect ratio of the same PNG",
  video: "Check source frame order during trims, holds, speed and reverse",
  opacity: "Check opaque and clear regions against black and white backgrounds",
  timeline: "Check duration, first and last frames, and the transition window",
  audio: "Check stereo PCM, sample positions, fading and mixing",
  encoding: "Check output contract, duration and seekable keyframe",
  preparation: "Compare prepared video and alpha behavior on cold import",
};
type Feature = keyof typeof inventory;
const source = (name: string) => readFileSync(import.meta.dir + "/" + name);
const textSource = (name: string) => readFileSync(import.meta.dir + "/" + name, "utf8").replaceAll("\r\n", "\n");
const base = { width: 320, height: 180, frames: 30, fps: 30 };
const pictures = textSource("studios/picture.tsx");
const clips = textSource("studios/media.tsx");
const font = "../../packages/engine/test/fixtures/fonts/";
function group(module: "picture" | "media", names: string, ...features: Feature[]): Definition[] {
  return names.split(" ").map(id => {
    const frames = id === "variable" ? 60 : id === "single" ? 1 : 30;
    const files: Record<string, Uint8Array | string> = {
      "film.tsx": 'import { ' + module + ' } from "./studio.tsx";\nexport default ' + module + '("' + id + '", ' + frames + ');\n',
      "studio.tsx": module === "picture" ? pictures : clips,
    };
    if (features.includes("text")) {
      files["Inter.woff2"] = source(font + "Inter.woff2");
      files["OFL-Inter.txt"] = textSource(font + "OFL-Inter.txt");
    }
    if (features.includes("image")) files["tile.png"] = source("assets/tile.png");
    if (features.includes("video")) {
      const name = id === "variable" ? "variable.mp4" : features.includes("opacity") ? "stripe.webm" : "pattern.mp4";
      files[name] = source("assets/" + name);
    }
    if (features.includes("audio")) {
      if (id !== "stereo") files["tones.wav"] = source("assets/tones.wav");
      if (id === "mix" || id === "stereo") files["ticks.flac"] = source("assets/ticks.flac");
    }
    return { ...base, id, frames, features, files };
  });
}
export const catalog: ReadonlyArray<Definition> = [
  { ...base, id: "clock", features: ["time", "encoding"], files: { "film.tsx": textSource("studios/clock.tsx") } },
  ...group("picture", "wrap align gap overflow", "layout"),
  ...group("picture", "weight kerning line-break caption", "text"),
  ...group("picture", "path border linear radial", "shapes"),
  ...group("picture", "rotate scale ease", "motion"),
  ...group("picture", "opacity multiply screen overlay soft-light color-dodge mask inverse", "composite"),
  ...group("picture", "blur shadow motion-blur", "effects"),
  ...group("picture", "cover contain filters", "image", "effects"),
  ...group("media", "trim fast reverse freeze variable", "video", "preparation"),
  ...group("media", "black white", "video", "preparation", "opacity"),
  ...group("media", "cut push wipe fade dissolve", "timeline"),
  ...group("media", "stereo mix fade-audio resample", "audio"),
  ...group("media", "single", "encoding", "timeline"),
];
