// Colors as authors write them: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba(), and a few names.
// This is the one definition: `t.color()` validates with it and the engine paints with it.

/** Straight (not premultiplied) RGBA, each channel 0–1. */
export interface Color {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export const transparent: Color = { r: 0, g: 0, b: 0, a: 0 };

const named: Readonly<Record<string, Color>> = {
  transparent,
  black: { r: 0, g: 0, b: 0, a: 1 },
  white: { r: 1, g: 1, b: 1, a: 1 },
};

/** The color a string names, or null when it isn't one. */
export function readColor(input: string): Color | null {
  const s = input.trim().toLowerCase();
  const known = named[s];
  if (known) return known;
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (!/^[0-9a-f]+$/.test(hex)) return null;
    const pair = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
    const single = (i: number) => parseInt(hex.charAt(i) + hex.charAt(i), 16) / 255;
    if (hex.length === 3 || hex.length === 4) return { r: single(0), g: single(1), b: single(2), a: hex.length === 4 ? single(3) : 1 };
    if (hex.length === 6 || hex.length === 8) return { r: pair(0), g: pair(2), b: pair(4), a: hex.length === 8 ? pair(6) : 1 };
    return null;
  }
  const body = /^rgba?\(([^)]*)\)$/.exec(s)?.[1];
  if (body === undefined) return null;
  const parts = body.split(/[\s,/]+/).filter((p) => p.length > 0);
  if (parts.length < 3 || parts.length > 4) return null;
  const channel = (p: string) => (p.endsWith("%") ? parseFloat(p) / 100 : parseFloat(p) / 255);
  const alpha = (p: string | undefined) => (p === undefined ? 1 : p.endsWith("%") ? parseFloat(p) / 100 : parseFloat(p));
  const [r, g, b, a] = [channel(parts[0] ?? ""), channel(parts[1] ?? ""), channel(parts[2] ?? ""), alpha(parts[3])];
  if ([r, g, b, a].some((v) => !Number.isFinite(v))) return null;
  return { r, g, b, a };
}

export const isColor = (input: string): boolean => readColor(input) !== null;

export const COLOR_FORMS = "#rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(), black, white or transparent";
