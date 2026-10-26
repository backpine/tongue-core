import { COLOR_FORMS, isColor, readColor, transparent } from "@tongue-core/film/model";
import type { BackgroundLayer, Color, Dim, GradientStop, Shadow, Side, GridTrack } from "./computed.ts";

// Parsers for the string-valued parts of the style subset. Results are cached by input string:
// the same markup is evaluated every frame.

export class StyleError extends Error {
  override readonly name = "StyleError";
}

/** Parses a color (cached: the same markup is evaluated every frame). The one reader of colors
 *  is film's, so what `t.color()` accepts is exactly what paints. */
const colors = new Map<string, Color>();
export function parseColor(input: string): Color {
  const cached = colors.get(input);
  if (cached) return cached;
  const color = readColor(input);
  if (!color) throw new StyleError(`"${input}" is not a color (use ${COLOR_FORMS}).`);
  colors.set(input, color);
  return color;
}

export { isColor, transparent };

/** Splits on commas that are not inside parentheses. */
export function splitTop(s: string, separator = ","): ReadonlyArray<string> {
  const out: Array<string> = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charAt(i);
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && (separator === " " ? /\s/.test(c) : c === separator)) {
      out.push(s.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(s.slice(start).trim());
  return out.filter((p) => p.length > 0);
}

export function parseLength(token: string): number {
  const v = parseFloat(token);
  if (!Number.isFinite(v) || !/^-?[\d.]+(px)?$/.test(token)) throw new StyleError(`"${token}" is not a length in pixels.`);
  return v;
}

export function dimOf(value: unknown, what: string): Dim {
  if (value === undefined || value === "auto") return { kind: "auto" };
  if (typeof value === "number") return { kind: "px", v: value };
  if (typeof value === "string" && /^-?[\d.]+%$/.test(value)) return { kind: "pct", v: parseFloat(value) };
  if (typeof value === "string" && /^-?[\d.]+px$/.test(value)) return { kind: "px", v: parseFloat(value) };
  throw new StyleError(`${what}: expected a number, a percentage or "auto", got ${JSON.stringify(value)}.`);
}

function stopsOf(parts: ReadonlyArray<string>): ReadonlyArray<GradientStop> {
  const raw = parts.map((p) => {
    const m = /^(.*?)(?:\s+(-?[\d.]+)%)?$/.exec(p.trim());
    const color = m?.[1] ?? p;
    const pct = m?.[2];
    return { color: parseColor(color), offset: pct === undefined ? null : parseFloat(pct) / 100 };
  });
  // Stops without positions are spread evenly between their neighbours, like CSS.
  return raw.map((s, i) => {
    if (s.offset !== null) return { color: s.color, offset: s.offset };
    if (i === 0) return { color: s.color, offset: 0 };
    if (i === raw.length - 1) return { color: s.color, offset: 1 };
    let prev = i - 1;
    while (prev > 0 && raw[prev]?.offset === null) prev--;
    let next = i + 1;
    while (next < raw.length - 1 && raw[next]?.offset === null) next++;
    const a = raw[prev]?.offset ?? 0, b = raw[next]?.offset ?? 1;
    return { color: s.color, offset: a + ((b - a) * (i - prev)) / (next - prev) };
  });
}

const sideAngles: Readonly<Record<string, number>> = { "to top": 0, "to right": 90, "to bottom": 180, "to left": 270, "to top right": 45, "to bottom right": 135, "to bottom left": 225, "to top left": 315 };
const places: Readonly<Record<string, readonly [number, number]>> = { center: [0.5, 0.5], top: [0.5, 0], bottom: [0.5, 1], left: [0, 0.5], right: [1, 0.5] };

function layerOf(s: string): BackgroundLayer {
  const fn = /^(linear|radial)-gradient\((.*)\)$/s.exec(s);
  if (!fn) return { kind: "color", color: parseColor(s) };
  const parts = splitTop(fn[2] ?? "");
  const head = parts[0] ?? "";
  if (fn[1] === "linear") {
    const deg = /^(-?[\d.]+)deg$/.exec(head);
    const side = sideAngles[head];
    if (deg?.[1] !== undefined) return { kind: "linear", angle: parseFloat(deg[1]), stops: stopsOf(parts.slice(1)) };
    if (side !== undefined) return { kind: "linear", angle: side, stops: stopsOf(parts.slice(1)) };
    return { kind: "linear", angle: 180, stops: stopsOf(parts) };
  }
  if (isColor(head.split(/\s+(?=-?[\d.]+%$)/)[0] ?? head)) return { kind: "radial", circle: false, at: [0.5, 0.5], stops: stopsOf(parts) };
  const circle = head.includes("circle");
  const at = /at\s+(.+)$/.exec(head)?.[1]?.trim().split(/\s+/) ?? [];
  const coord = (token: string | undefined, axis: 0 | 1): number => {
    if (token === undefined) return 0.5;
    if (token.endsWith("%")) return parseFloat(token) / 100;
    const place = places[token];
    return place ? place[axis] : 0.5;
  };
  const first = at[0], second = at[1];
  const pos: readonly [number, number] =
    at.length === 1 && first !== undefined && (first === "top" || first === "bottom") ? [0.5, coord(first, 1)] : [coord(first, 0), coord(second ?? (at.length === 1 ? "center" : undefined), 1)];
  return { kind: "radial", circle, at: pos, stops: stopsOf(parts.slice(1)) };
}

const backgrounds = new Map<string, ReadonlyArray<BackgroundLayer>>();
/** Background layers, bottom first (CSS lists them top first). */
export function parseBackground(input: string): ReadonlyArray<BackgroundLayer> {
  const cached = backgrounds.get(input);
  if (cached) return cached;
  const layers = splitTop(input).map(layerOf).reverse();
  backgrounds.set(input, layers);
  return layers;
}

const shadows = new Map<string, ReadonlyArray<Shadow>>();
export function parseShadows(input: string): ReadonlyArray<Shadow> {
  const cached = shadows.get(input);
  if (cached) return cached;
  const list = input.trim() === "none" ? [] : splitTop(input).map((one) => {
    const tokens = splitTop(one, " ");
    if (tokens.includes("inset")) throw new StyleError("Inset shadows are not supported.");
    const colorToken = tokens.find((t) => isColor(t));
    const lengths = tokens.filter((t) => t !== colorToken).map(parseLength);
    return { x: lengths[0] ?? 0, y: lengths[1] ?? 0, blur: lengths[2] ?? 0, spread: lengths[3] ?? 0, color: colorToken ? parseColor(colorToken) : { r: 0, g: 0, b: 0, a: 0.3 } };
  });
  shadows.set(input, list);
  return list;
}

export const noSide: Side = { width: 0, color: transparent };

export function parseBorder(input: string): Side {
  if (input.trim() === "none") return noSide;
  const tokens = splitTop(input, " ");
  const colorToken = tokens.find((t) => isColor(t));
  const widthToken = tokens.find((t) => /^[\d.]+(px)?$/.test(t));
  return { width: widthToken ? parseLength(widthToken) : 1, color: colorToken ? parseColor(colorToken) : { r: 0, g: 0, b: 0, a: 1 } };
}

/** "12px 20px" → [top, right, bottom, left] with CSS's 1–4 value expansion. */
export function parseBoxValues(input: number | string, allowAuto: boolean, what: string): readonly [Dim, Dim, Dim, Dim] {
  const tokens = typeof input === "number" ? [String(input)] : splitTop(input, " ");
  const dims = tokens.map((t): Dim => {
    if (t === "auto") {
      if (!allowAuto) throw new StyleError(`${what}: "auto" is not allowed here.`);
      return { kind: "auto" };
    }
    if (t.endsWith("%")) return { kind: "pct", v: parseFloat(t) };
    return { kind: "px", v: parseLength(t) };
  });
  const [a, b = a, c = a, d = b] = dims;
  if (!a || !b || !c || !d || dims.length > 4) throw new StyleError(`${what}: expected one to four values, got "${input}".`);
  return [a, b, c, d];
}

const tracks = new Map<string, ReadonlyArray<GridTrack>>();
export function parseTracks(input: string): ReadonlyArray<GridTrack> {
  const cached = tracks.get(input);
  if (cached) return cached;
  const expanded = input.replace(/repeat\(\s*(\d+)\s*,\s*([^)]+)\)/g, (_, n: string, track: string) => Array.from({ length: Number(n) }, () => track.trim()).join(" "));
  const list = splitTop(expanded, " ").map((t): GridTrack => {
    if (t === "auto") return { kind: "auto" };
    if (t.endsWith("fr")) return { kind: "fr", v: parseFloat(t) };
    return { kind: "px", v: parseLength(t) };
  });
  tracks.set(input, list);
  return list;
}
