import type { Dim, GridTrack, TextStyle } from "../style/computed.ts";
import type { FontLibrary, ResolvedFont } from "../text/fonts.ts";
import { layoutParagraph, minContentWidth, type InlineRun, type Paragraph } from "../text/paragraph.ts";
import type { Box, Picture } from "../evaluate/tree.ts";

// Block, flex, grid and stack layout for the style subset. Sizes are border-box (the engine's
// default, as if `* { box-sizing: border-box }`). Known differences from CSS: vertical margins
// never collapse, and absolutely positioned boxes are placed against their parent.

export interface LaidText {
  readonly paragraph: Paragraph;
  /** Paragraph origin (the content box's top-left), in stage coordinates. */
  readonly x: number;
  readonly y: number;
}

export interface LBox {
  readonly box: Box;
  /** Border box in stage coordinates. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly children: ReadonlyArray<LBox>;
  readonly text: LaidText | null;
}

export class LayoutError extends Error {
  override readonly name = "LayoutError";
}

export interface LayoutEnv {
  readonly fonts: FontLibrary;
  readonly imageSize: (picture: Picture) => { readonly width: number; readonly height: number };
}

interface Node {
  readonly box: Box;
  x: number;
  y: number;
  readonly w: number;
  readonly h: number;
  readonly children: ReadonlyArray<Node>;
  readonly paragraph: Paragraph | null;
  readonly textX: number;
  readonly textY: number;
}

const px = (d: Dim, base: number | null): number | null => (d.kind === "px" ? d.v : d.kind === "pct" && base !== null ? (base * d.v) / 100 : null);
const marginOf = (d: Dim, base: number) => px(d, base) ?? 0;
const hExtra = (b: Box) => b.style.padding[1] + b.style.padding[3] + b.style.border[1].width + b.style.border[3].width;
const vExtra = (b: Box) => b.style.padding[0] + b.style.padding[2] + b.style.border[0].width + b.style.border[2].width;
const clampTo = (v: number, min: number | null, max: number | null) => Math.max(min ?? -Infinity, Math.min(max ?? Infinity, v));
// A grid with no column template is one flexible column.
/** Slack for fitting a line: widths from percentages add up to a hair over the room they were cut from. */
const FITS_WITHIN = 1e-6;
const oneColumn: ReadonlyArray<GridTrack> = [{ kind: "fr", v: 1 }];
const inFlow = (b: Box) => b.style.display !== "none" && b.style.position !== "absolute";

export function layout(root: Box, width: number, height: number, env: LayoutEnv): LBox {
  const engine = new Engine(env);
  const node = engine.layout(root, { width, height }, { w: width, h: height });
  return engine.absolute(node, 0, 0);
}

class Engine {
  private readonly maxCache = new Map<Box, number>();
  private readonly minCache = new Map<Box, number>();
  private readonly nodes = new Map<Box, Array<{ readonly w: number; readonly h: number | null; readonly node: Node }>>();

  constructor(private readonly env: LayoutEnv) {}

  absolute(n: Node, ox: number, oy: number): LBox {
    const x = ox + n.x, y = oy + n.y;
    return {
      box: n.box, x, y, w: n.w, h: n.h,
      children: n.children.map((c) => this.absolute(c, x, y)),
      text: n.paragraph ? { paragraph: n.paragraph, x: x + n.textX, y: y + n.textY } : null,
    };
  }

  private fontFor(box: Box, style: TextStyle): ResolvedFont {
    const family = style.font;
    if (!family) throw new LayoutError(`<${box.tag}> has text but no fontFamily (set one on the Stage or an ancestor).`);
    const file = style.italic ? family.italic : family;
    if (!file) throw new LayoutError(`<${box.tag}> is italic, but font "${family.name}" has no italic file: declare it with font("${family.source}", { italic: "…" }).`);
    return this.env.fonts.resolve(file, style.fontWeight, style.fontSize, style.axes);
  }

  private runs(box: Box): ReadonlyArray<InlineRun> {
    if (box.content.kind !== "text") return [];
    return box.content.runs.map((r) => ({
      text: r.text,
      style: r.style,
      font: this.fontFor(box, r.style),
      owner: r.owner,
      visible: r.visible,
    }));
  }

  private paragraph(box: Box, maxWidth: number): Paragraph {
    const t = box.style.text;
    return layoutParagraph(this.runs(box), {
      maxWidth,
      align: t.textAlign,
      whiteSpace: t.whiteSpace,
      ellipsis: box.style.textOverflow === "ellipsis" && box.style.overflowHidden,
      strut: box.style.text.font ? { style: t, font: this.fontFor(box, t) } : null,
    });
  }

  private natural(box: Box): { readonly width: number; readonly height: number } | null {
    if (box.content.kind === "image") return this.env.imageSize(box.content.picture);
    if (box.content.kind === "svg") return { width: box.content.view[2], height: box.content.view[3] };
    return null;
  }

  /** Max-content border-box width. */
  maxContent(box: Box): number {
    const hit = this.maxCache.get(box);
    if (hit !== undefined) return hit;
    const s = box.style;
    const fixed = px(s.width, null);
    let w: number;
    if (fixed !== null) w = fixed;
    else {
      const nat = this.natural(box);
      const h = px(s.height, null);
      if (nat) w = h !== null ? (h * nat.width) / nat.height : nat.width;
      else if (s.aspectRatio !== null && h !== null) w = h * s.aspectRatio;
      else w = this.contentMax(box) + hExtra(box);
    }
    w = clampTo(w, px(s.minWidth, null), px(s.maxWidth, null));
    this.maxCache.set(box, w);
    return w;
  }

  private contentMax(box: Box): number {
    const c = box.content;
    if (c.kind === "text") return layoutParagraph(this.runs(box), { maxWidth: Infinity, align: "left", whiteSpace: box.style.text.whiteSpace, ellipsis: false, strut: null }).width;
    if (c.kind !== "boxes") return 0;
    const kids = c.children.filter(inFlow);
    const outer = (k: Box) => this.maxContent(k) + marginOf(k.style.margin[1], 0) + marginOf(k.style.margin[3], 0);
    const s = box.style;
    if (s.display === "flex" && s.direction === "row") return kids.reduce((sum, k) => sum + outer(k), 0) + s.columnGap * Math.max(0, kids.length - 1);
    if (s.display === "grid") return this.gridIntrinsic(box, kids, (k) => this.maxContent(k));
    return kids.reduce((m, k) => Math.max(m, outer(k)), 0);
  }

  /** Min-content border-box width (the narrowest it can be without overflowing). */
  minContent(box: Box): number {
    const hit = this.minCache.get(box);
    if (hit !== undefined) return hit;
    const s = box.style;
    const fixed = px(s.width, null);
    let w: number;
    if (fixed !== null) w = fixed;
    else if (box.content.kind === "image" || box.content.kind === "svg") w = s.overflowHidden ? 0 : this.maxContent(box);
    else if (box.content.kind === "text") w = minContentWidth(this.runs(box), s.text.whiteSpace) + hExtra(box);
    else {
      const kids = box.content.children.filter(inFlow);
      const outer = (k: Box) => this.minContent(k) + marginOf(k.style.margin[1], 0) + marginOf(k.style.margin[3], 0);
      // A row that wraps can narrow until each item has a line of its own.
      if (s.display === "flex" && s.direction === "row" && !s.wrap) w = kids.reduce((sum, k) => sum + outer(k), 0) + s.columnGap * Math.max(0, kids.length - 1);
      else if (s.display === "grid") w = this.gridIntrinsic(box, kids, (k) => this.minContent(k));
      else w = kids.reduce((m, k) => Math.max(m, outer(k)), 0);
      w += hExtra(box);
    }
    w = clampTo(w, px(s.minWidth, null), px(s.maxWidth, null));
    this.minCache.set(box, w);
    return w;
  }

  private gridIntrinsic(box: Box, kids: ReadonlyArray<Box>, size: (b: Box) => number): number {
    const tracks = box.style.columns.length > 0 ? box.style.columns : oneColumn;
    const widths = tracks.map((t) => (t.kind === "px" ? t.v : 0));
    let col = 0;
    for (const k of kids) {
      const span = Math.min(k.style.columnSpan, tracks.length);
      if (col + span > tracks.length) col = 0;
      if (span === 1) {
        const t = tracks[col];
        if (t && t.kind !== "px") widths[col] = Math.max(widths[col] ?? 0, size(k));
      }
      col = (col + span) % tracks.length;
    }
    return widths.reduce((s, v) => s + v, 0) + box.style.columnGap * (tracks.length - 1) + hExtra(box);
  }

  /** Border-box width for a box placed in `avail` (fill: like a block; fit: shrink to content). */
  widthIn(box: Box, avail: number, mode: "fill" | "fit"): number {
    const s = box.style;
    const margins = marginOf(s.margin[1], avail) + marginOf(s.margin[3], avail);
    const min = px(s.minWidth, avail), max = px(s.maxWidth, avail);
    const fixed = px(s.width, avail);
    if (fixed !== null) return clampTo(fixed, min, max);
    const nat = this.natural(box);
    const h = px(s.height, null);
    if (nat) return clampTo(h !== null ? (h * nat.width) / nat.height : Math.min(nat.width, avail - margins), min, max);
    if (s.aspectRatio !== null && h !== null) return clampTo(h * s.aspectRatio, min, max);
    if (mode === "fill") return clampTo(avail - margins, min, max);
    return clampTo(Math.max(this.minContent(box), Math.min(this.maxContent(box), avail - margins)), min, max);
  }

  layout(box: Box, avail: { readonly width: number; readonly height: number | null }, forced: { readonly w: number; readonly h?: number }): Node {
    const key = forced.h ?? null;
    const cached = this.nodes.get(box)?.find((e) => e.w === forced.w && e.h === key);
    if (cached) return cached.node;
    const node = this.compute(box, avail, forced.w, forced.h ?? null);
    const list = this.nodes.get(box) ?? [];
    list.push({ w: forced.w, h: key, node });
    this.nodes.set(box, list);
    return node;
  }

  private compute(box: Box, avail: { readonly width: number; readonly height: number | null }, w: number, forcedH: number | null): Node {
    const s = box.style;
    const innerW = Math.max(0, w - hExtra(box));
    const ownH = forcedH ?? px(s.height, avail.height);
    const nat = this.natural(box);
    const ratioH = s.aspectRatio !== null ? w / s.aspectRatio : nat ? (w * nat.height) / nat.width : null;
    const innerH = ownH !== null ? Math.max(0, ownH - vExtra(box)) : ratioH !== null ? Math.max(0, ratioH - vExtra(box)) : null;
    const left = s.padding[3] + s.border[3].width, top = s.padding[0] + s.border[0].width;

    let contentH = 0;
    let children: Array<Node> = [];
    let paragraph: Paragraph | null = null;
    const c = box.content;
    if (c.kind === "text") {
      paragraph = this.paragraph(box, innerW);
      contentH = paragraph.height;
    } else if (c.kind === "image" || c.kind === "svg") {
      contentH = ratioH !== null ? ratioH - vExtra(box) : 0;
    } else {
      const kids = c.children;
      const flowing = kids.filter(inFlow);
      const placed =
        s.display === "flex" ? this.flex(box, flowing, innerW, innerH, left, top)
        : s.display === "grid" ? this.grid(box, flowing, innerW, innerH, left, top)
        : s.display === "stack" ? this.stack(box, flowing, innerW, innerH, left, top)
        : this.block(flowing, innerW, innerH, left, top);
      contentH = placed.height;
      children = placed.nodes;
    }
    const h = clampTo(ownH ?? ratioH ?? contentH + vExtra(box), px(s.minHeight, avail.height), px(s.maxHeight, avail.height)) * (forcedH === null ? box.grow : 1);

    // Absolute children are placed against this box's padding box once its size is known.
    if (c.kind === "boxes") {
      const absolutes = c.children.filter((k) => k.style.display !== "none" && k.style.position === "absolute");
      const cbW = w - s.border[1].width - s.border[3].width, cbH = h - s.border[0].width - s.border[2].width;
      const ox = s.border[3].width, oy = s.border[0].width;
      const placedAbs = absolutes.map((k) => this.absoluteChild(k, cbW, cbH, ox, oy, left, top));
      // Keep document order (paint order) between in-flow and absolute children.
      const byBox = new Map<Box, Node>([...children, ...placedAbs].map((n) => [n.box, n]));
      children = c.children.flatMap((k) => byBox.get(k) ?? []);
    }

    // position: relative shifts the box without moving its siblings.
    for (const n of children) {
      if (n.box.style.position !== "relative") continue;
      const ks = n.box.style;
      n.x += px(ks.left, w) ?? -(px(ks.right, w) ?? 0);
      n.y += px(ks.top, h) ?? -(px(ks.bottom, h) ?? 0);
    }
    // Text directly inside a flex, grid or stack box is an anonymous item: align it like one.
    let textX = left, textY = top;
    if (paragraph && s.display !== "block" && s.display !== "inline") {
      const freeX = Math.max(0, innerW - paragraph.width), freeY = Math.max(0, h - vExtra(box) - paragraph.height);
      const f = (a: string) => (a === "center" ? 0.5 : a === "end" ? 1 : 0);
      const justify = s.justify === "center" ? 0.5 : s.justify === "end" ? 1 : 0;
      const [fx, fy] = s.display === "flex" ? (s.direction === "row" ? [justify, f(s.align)] : [f(s.align), justify]) : [f(s.justifyItems), f(s.align)];
      // A paragraph already aligned by textAlign spans the full width; only shift ragged-left text.
      if (s.text.textAlign === "left") textX += freeX * fx;
      textY += freeY * fy;
    }
    return { box, x: 0, y: 0, w, h, children, paragraph, textX, textY };
  }

  private absoluteChild(k: Box, cbW: number, cbH: number, ox: number, oy: number, staticX: number, staticY: number): Node {
    const s = k.style;
    const l = px(s.left, cbW), r = px(s.right, cbW), t = px(s.top, cbH), b = px(s.bottom, cbH);
    const ml = marginOf(s.margin[3], cbW), mr = marginOf(s.margin[1], cbW), mt = marginOf(s.margin[0], cbW), mb = marginOf(s.margin[2], cbW);
    const w = px(s.width, cbW) !== null || l === null || r === null ? this.widthIn(k, cbW, "fit") : Math.max(0, cbW - l - r - ml - mr);
    const ownH = px(s.height, cbH) ?? (t !== null && b !== null ? Math.max(0, cbH - t - b - mt - mb) : undefined);
    const node = ownH === undefined ? this.layout(k, { width: cbW, height: cbH }, { w }) : this.layout(k, { width: cbW, height: cbH }, { w, h: ownH });
    node.x = l !== null ? ox + l + ml : r !== null ? ox + cbW - r - mr - node.w : staticX + ml;
    node.y = t !== null ? oy + t + mt : b !== null ? oy + cbH - b - mb - node.h : staticY + mt;
    return node;
  }

  private block(kids: ReadonlyArray<Box>, innerW: number, innerH: number | null, left: number, top: number) {
    let y = top;
    const nodes: Array<Node> = [];
    for (const k of kids) {
      const s = k.style;
      const w = this.widthIn(k, innerW, "fill");
      const node = this.layout(k, { width: innerW, height: innerH }, { w });
      const mt = marginOf(s.margin[0], innerW), mb = marginOf(s.margin[2], innerW);
      const autoL = s.margin[3].kind === "auto", autoR = s.margin[1].kind === "auto";
      const ml = marginOf(s.margin[3], innerW), mr = marginOf(s.margin[1], innerW);
      const free = innerW - w - ml - mr;
      node.x = left + (autoL && autoR ? free / 2 + ml : autoL ? free + ml : ml);
      node.y = y + mt;
      y += mt + node.h + mb;
      nodes.push(node);
    }
    return { nodes, height: y - top };
  }

  private stack(box: Box, kids: ReadonlyArray<Box>, innerW: number, innerH: number | null, left: number, top: number) {
    const s = box.style;
    const sized = kids.map((k) => {
      const w = s.justifyItems === "stretch" ? this.widthIn(k, innerW, "fill") : this.widthIn(k, innerW, "fit");
      return this.layout(k, { width: innerW, height: innerH }, s.align === "stretch" && innerH !== null && k.style.height.kind === "auto" ? { w, h: innerH } : { w });
    });
    const height = innerH ?? sized.reduce((m, n) => Math.max(m, n.h), 0);
    for (const n of sized) {
      const fx = s.justifyItems === "center" ? 0.5 : s.justifyItems === "end" ? 1 : 0;
      const fy = s.align === "center" ? 0.5 : s.align === "end" ? 1 : 0;
      n.x = left + (innerW - n.w) * fx;
      n.y = top + (height - n.h) * fy;
    }
    return { nodes: sized, height };
  }

  private grid(box: Box, kids: ReadonlyArray<Box>, innerW: number, innerH: number | null, left: number, top: number) {
    const s = box.style;
    const tracks = s.columns.length > 0 ? s.columns : oneColumn;
    const n = tracks.length;
    // Place items row by row.
    const cells: Array<{ readonly box: Box; readonly row: number; readonly col: number; readonly span: number }> = [];
    let row = 0, col = 0;
    for (const k of kids) {
      const span = Math.min(k.style.columnSpan, n);
      if (col + span > n) { row++; col = 0; }
      cells.push({ box: k, row, col, span });
      col += span;
      if (col >= n) { row++; col = 0; }
    }
    // Track widths: fixed, then auto (content), then fr shares what is left.
    const widths = tracks.map((t) => (t.kind === "px" ? t.v : 0));
    tracks.forEach((t, i) => {
      if (t.kind !== "auto") return;
      widths[i] = cells.filter((c) => c.col === i && c.span === 1).reduce((m, c) => Math.max(m, this.maxContent(c.box)), 0);
    });
    const gaps = s.columnGap * (n - 1);
    const frTotal = tracks.reduce((sum, t) => sum + (t.kind === "fr" ? t.v : 0), 0);
    const used = widths.reduce((sum, v) => sum + v, 0);
    const free = Math.max(0, innerW - gaps - used);
    tracks.forEach((t, i) => { if (t.kind === "fr") widths[i] = (free * t.v) / frTotal; });
    const xs: Array<number> = [];
    widths.reduce((x, w, i) => { xs[i] = x; return x + w + s.columnGap; }, 0);

    const rows = row + (col > 0 ? 1 : 0);
    const laid = cells.map((c) => {
      const cellW = widths.slice(c.col, c.col + c.span).reduce((a, b) => a + b, 0) + s.columnGap * (c.span - 1);
      const w = this.widthIn(c.box, cellW, s.justifyItems === "stretch" ? "fill" : "fit");
      return { cell: c, cellW, node: this.layout(c.box, { width: cellW, height: null }, { w }) };
    });
    const heights = Array.from({ length: rows }, (_, r) => laid.filter((l) => l.cell.row === r).reduce((m, l) => Math.max(m, l.node.h + marginOf(l.cell.box.style.margin[0], 0) + marginOf(l.cell.box.style.margin[2], 0)), 0));
    // Like CSS's stretched auto rows: a grid with a definite height shares the spare height.
    if (innerH !== null && rows > 0) {
      const spare = innerH - heights.reduce((a, b) => a + b, 0) - s.rowGap * (rows - 1);
      if (spare > 0) for (let r = 0; r < rows; r++) heights[r] = (heights[r] ?? 0) + spare / rows;
    }
    const ys: Array<number> = [];
    heights.reduce((y, h, i) => { ys[i] = y; return y + h + s.rowGap; }, 0);
    const nodes = laid.map((l) => {
      const rowH = heights[l.cell.row] ?? 0;
      const stretch = s.align === "stretch" && l.cell.box.style.height.kind === "auto";
      const node = stretch && l.node.h !== rowH ? this.layout(l.cell.box, { width: l.cellW, height: rowH }, { w: l.node.w, h: rowH }) : l.node;
      const fx = s.justifyItems === "center" ? 0.5 : s.justifyItems === "end" ? 1 : 0;
      const fy = s.align === "center" ? 0.5 : s.align === "end" ? 1 : 0;
      node.x = left + (xs[l.cell.col] ?? 0) + (l.cellW - node.w) * fx;
      node.y = top + (ys[l.cell.row] ?? 0) + (rowH - node.h) * fy;
      return node;
    });
    const height = heights.reduce((a, b) => a + b, 0) + s.rowGap * Math.max(0, rows - 1);
    return { nodes, height: innerH ?? height };
  }

  private flex(box: Box, kids: ReadonlyArray<Box>, innerW: number, innerH: number | null, left: number, top: number) {
    const s = box.style;
    const row = s.direction === "row";
    const gap = row ? s.columnGap : s.rowGap;
    const crossGap = row ? s.rowGap : s.columnGap;
    const mainAvail = row ? innerW : innerH;
    const crossAvail = row ? innerH : innerW;
    // A column with no height has nothing to wrap against: everything fits.
    const wraps = s.wrap && mainAvail !== null;
    const alignOf = (k: Box) => (k.style.alignSelf === "auto" ? s.align : k.style.alignSelf);

    const items = kids.map((k) => {
      const ks = k.style;
      const m = ks.margin.map((d) => marginOf(d, innerW));
      const mainMargin = row ? (m[1] ?? 0) + (m[3] ?? 0) : (m[0] ?? 0) + (m[2] ?? 0);
      const crossMargin = row ? (m[0] ?? 0) + (m[2] ?? 0) : (m[1] ?? 0) + (m[3] ?? 0);
      const specifiedMain = row ? px(ks.width, innerW) : px(ks.height, innerH);
      const minMain = row ? px(ks.minWidth, innerW) : px(ks.minHeight, innerH);
      const maxMain = row ? px(ks.maxWidth, innerW) : px(ks.maxHeight, innerH);
      const crossFor = (): number => {
        if (row) return 0;
        // Wrapped columns are as wide as their widest item, so an item can't fill one yet.
        const stretch = !wraps && alignOf(k) === "stretch" && ks.width.kind === "auto";
        return stretch ? Math.max(0, innerW - crossMargin) : this.widthIn(k, innerW, "fit");
      };
      let basis = px(ks.basis, mainAvail) ?? specifiedMain;
      if (basis === null) {
        if (row) basis = this.maxContent(k);
        else {
          const w = crossFor();
          basis = this.layout(k, { width: innerW, height: null }, { w }).h;
        }
      }
      // CSS's automatic minimum size: a flex item does not shrink below its content.
      const autoMin = minMain ?? (ks.overflowHidden ? 0 : row ? this.minContent(k) : 0);
      return { box: k, basis, hyp: clampTo(basis, autoMin, maxMain), minMain: autoMin, maxMain, mainMargin, crossMargin, m, crossFor };
    });

    // Each line sizes its own items along the main axis, then lays them out to learn its cross size.
    const lines = (s.wrap && mainAvail !== null ? breakLines(items, mainAvail, gap) : [items]).map((line) => {
      const totalGap = gap * Math.max(0, line.length - 1);
      const sizes = line.map((i) => i.hyp);
      if (mainAvail !== null) {
        const free = mainAvail - totalGap - line.reduce((sum, i, n) => sum + (sizes[n] ?? 0) + i.mainMargin, 0);
        const growTotal = line.reduce((sum, i) => sum + i.box.style.grow, 0);
        const shrinkTotal = line.reduce((sum, i) => sum + i.box.style.shrink * i.basis, 0);
        if (free > 0 && growTotal > 0) line.forEach((i, n) => { sizes[n] = clampTo((sizes[n] ?? 0) + (free * i.box.style.grow) / growTotal, i.minMain, i.maxMain); });
        else if (free < 0 && shrinkTotal > 0) line.forEach((i, n) => { sizes[n] = clampTo((sizes[n] ?? 0) + (free * i.box.style.shrink * i.basis) / shrinkTotal, i.minMain, i.maxMain); });
      }
      const first = line.map((i, n) => {
        const main = sizes[n] ?? 0;
        if (row) return this.layout(i.box, { width: innerW, height: innerH }, { w: main });
        return this.layout(i.box, { width: innerW, height: innerH }, { w: i.crossFor(), h: main });
      });
      const natural = first.reduce((mx, node, n) => Math.max(mx, (row ? node.h : node.w) + (line[n]?.crossMargin ?? 0)), 0);
      return { items: line, first, totalGap, natural };
    });

    // A line that can't wrap fills the box. Wrapped lines take their tallest item, then share what
    // is left of a definite size equally (CSS's align-content: stretch, the default).
    const naturalTotal = lines.reduce((sum, l) => sum + l.natural, 0) + crossGap * Math.max(0, lines.length - 1);
    const share = wraps && crossAvail !== null && lines.length > 0 ? Math.max(0, crossAvail - naturalTotal) / lines.length : 0;
    const crossSizes = lines.map((l) => (wraps ? l.natural + share : crossAvail ?? l.natural));

    const placed: Array<Node> = [];
    let lineStart = 0, mainEnd = 0;
    lines.forEach((line, lineIndex) => {
      const crossSize = crossSizes[lineIndex] ?? 0;
      const nodes = line.items.map((i, n) => {
        const node = line.first[n];
        if (!node) throw new LayoutError("flex item missing");
        const stretch = alignOf(i.box) === "stretch" && (row ? i.box.style.height.kind === "auto" : i.box.style.width.kind === "auto");
        if (!stretch) return node;
        const target = Math.max(0, crossSize - i.crossMargin);
        if (row && node.h !== target) return this.layout(i.box, { width: innerW, height: target }, { w: node.w, h: target });
        if (!row && node.w !== target) return this.layout(i.box, { width: innerW, height: innerH }, { w: target, h: node.h });
        return node;
      });

      const used = nodes.reduce((sum, node, n) => sum + (row ? node.w : node.h) + (line.items[n]?.mainMargin ?? 0), 0) + line.totalGap;
      const space = mainAvail === null ? 0 : mainAvail - used;
      const autoMargins = line.items.reduce((c, i) => c + (row ? [i.box.style.margin[1], i.box.style.margin[3]] : [i.box.style.margin[0], i.box.style.margin[2]]).filter((d) => d.kind === "auto").length, 0);
      let pos = 0, between = gap;
      if (autoMargins === 0 && space > 0) {
        const count = line.items.length;
        if (s.justify === "center") pos = space / 2;
        else if (s.justify === "end") pos = space;
        else if (s.justify === "space-between" && count > 1) between = gap + space / (count - 1);
        else if (s.justify === "space-around" && count > 0) { pos = space / count / 2; between = gap + space / count; }
        else if (s.justify === "space-evenly" && count > 0) { pos = space / (count + 1); between = gap + space / (count + 1); }
      }
      const perAuto = autoMargins > 0 && space > 0 ? space / autoMargins : 0;
      nodes.forEach((node, n) => {
        const i = line.items[n];
        if (!i) return;
        const ms = i.box.style.margin;
        const [before, after] = row ? [ms[3], ms[1]] : [ms[0], ms[2]];
        const lead = (row ? (i.m[3] ?? 0) : (i.m[0] ?? 0)) + (before.kind === "auto" ? perAuto : 0);
        const trail = (row ? (i.m[1] ?? 0) : (i.m[2] ?? 0)) + (after.kind === "auto" ? perAuto : 0);
        const main = row ? node.w : node.h;
        const cross = row ? node.h : node.w;
        const crossLead = lineStart + (row ? (i.m[0] ?? 0) : (i.m[3] ?? 0));
        const a = alignOf(i.box);
        const crossOffset = a === "center" ? (crossSize - cross - i.crossMargin) / 2 : a === "end" ? crossSize - cross - i.crossMargin : 0;
        if (row) { node.x = left + pos + lead; node.y = top + crossLead + crossOffset; }
        else { node.y = top + pos + lead; node.x = left + crossLead + crossOffset; }
        pos += lead + main + trail + (n < nodes.length - 1 ? between : 0);
      });
      mainEnd = Math.max(mainEnd, pos);
      lineStart += crossSize + crossGap;
      placed.push(...nodes);
    });
    const crossTotal = crossSizes.reduce((sum, size) => sum + size, 0) + crossGap * Math.max(0, lines.length - 1);
    const height = row ? innerH ?? crossTotal : innerH ?? mainEnd;
    return { nodes: placed, height };
  }
}

/** CSS's line breaking: an item starts a new line when it wouldn't fit on this one, and every line
 *  holds at least one item, however wide. */
function breakLines<T extends { readonly hyp: number; readonly mainMargin: number }>(items: ReadonlyArray<T>, room: number, gap: number): ReadonlyArray<ReadonlyArray<T>> {
  const lines: Array<Array<T>> = [];
  let used = 0;
  for (const item of items) {
    const outer = item.hyp + item.mainMargin;
    const line = lines.at(-1);
    if (line && used + gap + outer <= room + FITS_WITHIN) {
      line.push(item);
      used += gap + outer;
    } else {
      lines.push([item]);
      used = outer;
    }
  }
  return lines;
}
