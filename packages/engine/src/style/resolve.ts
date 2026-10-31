import { isFontAsset } from "@tongue-core/film/model";
import type { PropRecord } from "@tongue-core/film/model";
import { dimOf, noSide, parseBackground, parseBorder, parseBoxValues, parseColor, parseShadows, parseTracks, StyleError } from "./parse.ts";
import type { Color, Computed, Dim, Display, FlexAlign, FlexJustify, LineHeight, Override, Side, TextStyle } from "./computed.ts";

// Turns the raw `style` record of an element into a Computed style. JSX props reach the engine
// untyped at runtime, so every property is read through a checked accessor here, once.

const isRecord = (v: unknown): v is PropRecord => typeof v === "object" && v !== null && !Array.isArray(v);

export const recordOf = (v: unknown, what: string): PropRecord | null => {
  if (v === undefined || v === null) return null;
  if (!isRecord(v)) throw new StyleError(`${what} must be an object.`);
  return v;
};

function num(r: PropRecord, key: string): number | undefined {
  const v = r[key];
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new StyleError(`${key}: expected a number, got ${JSON.stringify(v)}.`);
  return v;
}

function text(r: PropRecord, key: string): string | undefined {
  const v = r[key];
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new StyleError(`${key}: expected a string, got ${JSON.stringify(v)}.`);
  return v;
}

function pick<T extends string>(r: PropRecord, key: string, options: ReadonlyArray<T>): T | undefined {
  const v = r[key];
  if (v === undefined) return undefined;
  const found = options.find((o) => o === v);
  if (found === undefined) throw new StyleError(`${key}: expected one of ${options.join(", ")}, got ${JSON.stringify(v)}.`);
  return found;
}

/** A pair of finite numbers, or undefined when the property is absent. */
function pair(r: PropRecord, key: string): readonly [number, number] | undefined {
  const v = r[key];
  if (v === undefined) return undefined;
  if (Array.isArray(v) && v.length === 2 && typeof v[0] === "number" && Number.isFinite(v[0]) && typeof v[1] === "number" && Number.isFinite(v[1])) return [v[0], v[1]];
  throw new StyleError(`${key}: expected [x, y] as fractions of the box, like [0.5, 0.5], got ${JSON.stringify(v)}.`);
}

function perspectiveOf(v: number | undefined): number | null {
  if (v === undefined) return null;
  if (!(v > 0)) throw new StyleError(`perspective: expected a camera distance above 0, got ${v}.`);
  return v;
}

const numOrString = (r: PropRecord, key: string): number | string | undefined => {
  const v = r[key];
  if (v === undefined || typeof v === "number" || typeof v === "string") return v;
  throw new StyleError(`${key}: expected a number or a string.`);
};

const flexAlign = (v: "stretch" | "flex-start" | "center" | "flex-end" | "start" | "end" | undefined, fallback: FlexAlign): FlexAlign =>
  v === undefined ? fallback : v === "flex-start" ? "start" : v === "flex-end" ? "end" : v;

const justifyOf = (v: string | undefined): FlexJustify => {
  switch (v) {
    case "center": return "center";
    case "flex-end": case "end": return "end";
    case "space-between": return "space-between";
    case "space-around": return "space-around";
    case "space-evenly": return "space-evenly";
    default: return "start";
  }
};

export const rootText: TextStyle = {
  font: null,
  fontSize: 16,
  fontWeight: 400,
  italic: false,
  axes: {},
  shadows: [],
  lineHeight: { kind: "multiple", v: 1.25 },
  letterSpacing: 0,
  textAlign: "left",
  whiteSpace: "normal",
  color: { r: 0, g: 0, b: 0, a: 1 },
};

const inlineTags = new Set(["span", "em", "strong", "b", "label"]);
export const isInlineTag = (tag: string) => inlineTags.has(tag);

const auto: Dim = { kind: "auto" };
const zero: Dim = { kind: "px", v: 0 };

/** The text style an element passes to its children. */
export function textStyleOf(r: PropRecord | null, parent: TextStyle, tag: string): TextStyle {
  const bold = tag === "strong" || tag === "b" ? 700 : null;
  // <em> leans when the font has an italic file to lean with, and otherwise stays as it is.
  const emphasis = (font: TextStyle["font"]) => tag === "em" && font?.italic !== undefined;
  if (!r) return bold === null && !emphasis(parent.font) ? parent : { ...parent, fontWeight: bold ?? parent.fontWeight, italic: parent.italic || emphasis(parent.font) };
  const family = r["fontFamily"];
  if (family !== undefined && !isFontAsset(family)) throw new StyleError("fontFamily: expected a font asset from font().");
  const fontStyle = pick(r, "fontStyle", ["normal", "italic"]);
  const textShadow = text(r, "textShadow");
  const shadows = textShadow === undefined ? parent.shadows : parseShadows(textShadow);
  if (shadows.some((s) => s.inset)) throw new StyleError("textShadow: inset is for boxShadow; text shadows are always outside.");
  const lh = r["lineHeight"];
  let lineHeight: LineHeight = parent.lineHeight;
  if (typeof lh === "number") lineHeight = { kind: "multiple", v: lh };
  else if (typeof lh === "string" && /^[\d.]+px$/.test(lh)) lineHeight = { kind: "px", v: parseFloat(lh) };
  else if (lh !== undefined) throw new StyleError(`lineHeight: expected a number or "Npx", got ${JSON.stringify(lh)}.`);
  const color = text(r, "color");
  return {
    font: family ?? parent.font,
    fontSize: num(r, "fontSize") ?? parent.fontSize,
    fontWeight: num(r, "fontWeight") ?? bold ?? parent.fontWeight,
    italic: fontStyle === undefined ? parent.italic || emphasis(family ?? parent.font) : fontStyle === "italic",
    // Axes belong to a font: a new family starts without the ones it inherited.
    axes: axesOf(r, family === undefined || family === parent.font ? parent.axes : {}),
    shadows,
    lineHeight,
    letterSpacing: num(r, "letterSpacing") ?? parent.letterSpacing,
    textAlign: pick(r, "textAlign", ["left", "center", "right"]) ?? parent.textAlign,
    whiteSpace: pick(r, "whiteSpace", ["normal", "nowrap", "pre", "pre-line"]) ?? parent.whiteSpace,
    color: color === undefined ? parent.color : parseColor(color),
  };
}

function axesOf(r: PropRecord, parent: Readonly<Record<string, number>>): Readonly<Record<string, number>> {
  const v = r["fontAxes"];
  if (v === undefined) return parent;
  if (!isRecord(v)) throw new StyleError(`fontAxes: expected axis tags and numbers, like { SOFT: 100 }, got ${JSON.stringify(v)}.`);
  const out: Record<string, number> = { ...parent };
  for (const [tag, value] of Object.entries(v)) {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new StyleError(`fontAxes: ${tag} must be a number, got ${JSON.stringify(value)}.`);
    out[tag] = value;
  }
  return out;
}

function sides(r: PropRecord): readonly [Side, Side, Side, Side] {
  const all = text(r, "border");
  const base = all === undefined ? noSide : parseBorder(all);
  const one = (key: string) => {
    const v = text(r, key);
    return v === undefined ? base : parseBorder(v);
  };
  return [one("borderTop"), one("borderRight"), one("borderBottom"), one("borderLeft")];
}

function radii(r: PropRecord): readonly [Dim, Dim, Dim, Dim] {
  const v = r["borderRadius"];
  if (v === undefined) return [zero, zero, zero, zero];
  if (typeof v === "number") return [{ kind: "px", v }, { kind: "px", v }, { kind: "px", v }, { kind: "px", v }];
  if (typeof v === "string") return parseBoxValues(v, false, "borderRadius");
  throw new StyleError("borderRadius: expected a number or a string.");
}

function boxSide(r: PropRecord, all: string, key: string, allowAuto: boolean, index: 0 | 1 | 2 | 3): Dim {
  const one = r[key];
  if (one !== undefined) {
    if (one === "auto" && allowAuto) return auto;
    if (typeof one === "number") return { kind: "px", v: one };
    throw new StyleError(`${key}: expected a number${allowAuto ? ' or "auto"' : ""}.`);
  }
  const shorthand = numOrString(r, all);
  return shorthand === undefined ? zero : parseBoxValues(shorthand, allowAuto, all)[index];
}

const pxOf = (d: Dim) => (d.kind === "px" ? d.v : 0);

export function computeStyle(r: PropRecord | null, parentText: TextStyle, tag: string): Computed {
  const textStyle = textStyleOf(r, parentText, tag);
  const fallbackDisplay: Display = isInlineTag(tag) ? "inline" : "block";
  if (!r) return defaults(textStyle, fallbackDisplay);
  const inset = r["inset"];
  const edge = (key: string) => dimOf(r[key] ?? inset, key);
  const flex = num(r, "flex");
  const placeItems = pick(r, "placeItems", ["center", "start", "end", "stretch"]);
  const align = flexAlign(pick(r, "alignItems", ["stretch", "flex-start", "center", "flex-end", "start", "end"]), placeItems ?? "stretch");
  const alignSelfRaw = pick(r, "alignSelf", ["auto", "stretch", "flex-start", "center", "flex-end", "start", "end"]);
  const background = text(r, "background");
  const shadow = text(r, "boxShadow");
  const columns = text(r, "gridTemplateColumns");
  const span = text(r, "gridColumn");
  const objectPosition = r["objectPosition"];
  const position = pick(r, "position", ["relative", "absolute"]);
  return {
    display: pick(r, "display", ["block", "flex", "grid", "stack", "inline", "none"]) ?? fallbackDisplay,
    position: position ?? "static",
    top: edge("top"),
    right: edge("right"),
    bottom: edge("bottom"),
    left: edge("left"),
    width: dimOf(r["width"], "width"),
    height: dimOf(r["height"], "height"),
    minWidth: dimOf(r["minWidth"], "minWidth"),
    maxWidth: dimOf(r["maxWidth"], "maxWidth"),
    minHeight: dimOf(r["minHeight"], "minHeight"),
    maxHeight: dimOf(r["maxHeight"], "maxHeight"),
    aspectRatio: num(r, "aspectRatio") ?? null,
    padding: [
      pxOf(boxSide(r, "padding", "paddingTop", false, 0)),
      pxOf(boxSide(r, "padding", "paddingRight", false, 1)),
      pxOf(boxSide(r, "padding", "paddingBottom", false, 2)),
      pxOf(boxSide(r, "padding", "paddingLeft", false, 3)),
    ],
    margin: [
      boxSide(r, "margin", "marginTop", true, 0),
      boxSide(r, "margin", "marginRight", true, 1),
      boxSide(r, "margin", "marginBottom", true, 2),
      boxSide(r, "margin", "marginLeft", true, 3),
    ],
    rowGap: num(r, "rowGap") ?? num(r, "gap") ?? 0,
    columnGap: num(r, "columnGap") ?? num(r, "gap") ?? 0,
    direction: pick(r, "flexDirection", ["row", "column"]) ?? "row",
    wrap: pick(r, "flexWrap", ["nowrap", "wrap"]) === "wrap",
    justify: justifyOf(pick(r, "justifyContent", ["flex-start", "center", "flex-end", "space-between", "space-around", "space-evenly", "start", "end"])),
    align,
    justifyItems: placeItems === undefined ? "stretch" : placeItems,
    alignSelf: alignSelfRaw === undefined || alignSelfRaw === "auto" ? "auto" : flexAlign(alignSelfRaw, "stretch"),
    grow: num(r, "flexGrow") ?? flex ?? 0,
    shrink: num(r, "flexShrink") ?? 1,
    basis: flex !== undefined && r["flexBasis"] === undefined ? zero : dimOf(r["flexBasis"], "flexBasis"),
    columns: columns === undefined ? [] : parseTracks(columns),
    columnSpan: span === undefined ? 1 : Math.max(1, parseInt(/span\s+(\d+)/.exec(span)?.[1] ?? "1", 10)),
    overflowHidden: pick(r, "overflow", ["visible", "hidden"]) === "hidden",
    zIndex: num(r, "zIndex") ?? 0,
    background: background === undefined ? [] : parseBackground(background),
    border: sides(r),
    radius: radii(r),
    shadows: shadow === undefined ? [] : parseShadows(shadow),
    opacity: num(r, "opacity") ?? 1,
    blur: num(r, "blur") ?? 0,
    brightness: num(r, "brightness") ?? 1,
    saturate: num(r, "saturate") ?? 1,
    perspective: perspectiveOf(num(r, "perspective")),
    perspectiveOrigin: pair(r, "perspectiveOrigin") ?? [0.5, 0.5],
    contrast: num(r, "contrast") ?? 1,
    hueRotate: num(r, "hueRotate") ?? 0,
    blend: pick(r, "blend", ["normal", "multiply", "screen", "overlay", "soft-light", "color-dodge"]) ?? "normal",
    transform: { x: num(r, "x") ?? 0, y: num(r, "y") ?? 0, scale: num(r, "scale") ?? 1, rotate: num(r, "rotate") ?? 0, turn: num(r, "turn") ?? 0, tilt: num(r, "tilt") ?? 0, origin: pair(r, "transformOrigin") ?? [0.5, 0.5] },
    text: textStyle,
    textOverflow: pick(r, "textOverflow", ["clip", "ellipsis"]) ?? "clip",
    objectFit: pick(r, "objectFit", ["cover", "contain", "fill"]) ?? "fill",
    objectPosition: Array.isArray(objectPosition) && typeof objectPosition[0] === "number" && typeof objectPosition[1] === "number" ? [objectPosition[0], objectPosition[1]] : [0.5, 0.5],
  };
}

export function defaults(textStyle: TextStyle, display: Display): Computed {
  return {
    display,
    position: "static",
    top: auto, right: auto, bottom: auto, left: auto,
    width: auto, height: auto, minWidth: auto, maxWidth: auto, minHeight: auto, maxHeight: auto,
    aspectRatio: null,
    padding: [0, 0, 0, 0],
    margin: [zero, zero, zero, zero],
    rowGap: 0, columnGap: 0,
    direction: "row", wrap: false, justify: "start", align: "stretch", justifyItems: "stretch", alignSelf: "auto",
    grow: 0, shrink: 1, basis: auto,
    columns: [], columnSpan: 1,
    overflowHidden: false, zIndex: 0,
    background: [], border: [noSide, noSide, noSide, noSide], radius: [zero, zero, zero, zero], shadows: [],
    opacity: 1, blur: 0, brightness: 1, saturate: 1, perspective: null, perspectiveOrigin: [0.5, 0.5], contrast: 1, hueRotate: 0, blend: "normal",
    transform: { x: 0, y: 0, scale: 1, rotate: 0, turn: 0, tilt: 0, origin: [0.5, 0.5] },
    text: textStyle, textOverflow: "clip", objectFit: "fill", objectPosition: [0.5, 0.5],
  };
}

export function overrideOf(v: unknown, what: string): Override | null {
  const r = recordOf(v, what);
  if (!r) return null;
  const color = (key: string): Color | null => {
    const s = text(r, key);
    return s === undefined ? null : parseColor(s);
  };
  const border = text(r, "border");
  return {
    background: color("background"),
    color: color("color"),
    borderColor: border === undefined ? null : parseBorder(border).color,
    scale: num(r, "scale") ?? null,
    opacity: num(r, "opacity") ?? null,
    y: num(r, "y") ?? null,
  };
}
