import type { FontAsset } from "@tongue-core/film/model";
import type { FontFile, FontInstance, PathVerb } from "./font-types.ts";

export class FontMissing extends Error {
  override readonly name = "FontMissing";
}

export class FontAxisError extends Error {
  override readonly name = "FontAxisError";
}

export interface ResolvedFont {
  /** Small integer used in display lists; stable for the life of this library. */
  readonly id: number;
  readonly instance: FontInstance;
  /** Font units to pixels at the requested size. */
  readonly scale: number;
}

/** Loaded font files and the instances the film asks for. Optical size follows the font size
 *  (like CSS `font-optical-sizing: auto`), so a 150px headline gets the display cut. */
export class FontLibrary {
  private readonly files = new Map<string, FontFile>();
  private readonly ids = new Map<string, number>();
  private readonly byId = new Map<number, FontInstance>();

  add(asset: FontAsset, file: FontFile): void {
    this.files.set(asset.name, file);
  }

  has(asset: FontAsset): boolean {
    return this.files.has(asset.name);
  }

  resolve(asset: FontAsset, weight: number, size: number, axes: Readonly<Record<string, number>> = {}): ResolvedFont {
    const file = this.files.get(asset.name);
    if (!file) throw new FontMissing(`Font "${asset.name}" is not loaded (was it listed in the film's assets?).`);
    const settings: Record<string, number> = {};
    for (const axis of file.axes) {
      if (axis.tag === "wght") settings["wght"] = weight;
      // Round optical size so animated sizes reuse a handful of instances.
      if (axis.tag === "opsz") settings["opsz"] = Math.round(Math.min(axis.max, Math.max(axis.min, size)));
    }
    for (const [tag, value] of Object.entries(axes)) {
      if (!file.axes.some((a) => a.tag === tag)) throw new FontAxisError(`fontAxes: font "${asset.name}" has no axis "${tag}"${file.axes.length > 0 ? `; it has ${file.axes.map((a) => a.tag).join(", ")}` : ": it isn't a variable font"}.`);
      settings[tag] = value;
    }
    const instance = file.instance(settings);
    let id = this.ids.get(instance.key);
    if (id === undefined) {
      id = this.ids.size + 1;
      this.ids.set(instance.key, id);
      this.byId.set(id, instance);
    }
    return { id, instance, scale: size / instance.metrics.unitsPerEm };
  }

  instanceById(id: number): FontInstance | undefined {
    return this.byId.get(id);
  }
}

/** A glyph outline in em units (what the rasterizer's define_glyph expects). */
export function outlineInEm(instance: FontInstance, glyph: number): ReadonlyArray<PathVerb> {
  const k = 1 / instance.metrics.unitsPerEm;
  return instance.outline(glyph).map((v): PathVerb => {
    switch (v.kind) {
      case "move": return { kind: "move", x: v.x * k, y: v.y * k };
      case "line": return { kind: "line", x: v.x * k, y: v.y * k };
      case "quad": return { kind: "quad", cx: v.cx * k, cy: v.cy * k, x: v.x * k, y: v.y * k };
      case "cubic": return { kind: "cubic", c1x: v.c1x * k, c1y: v.c1y * k, c2x: v.c2x * k, c2y: v.c2y * k, x: v.x * k, y: v.y * k };
      case "close": return v;
    }
  });
}
