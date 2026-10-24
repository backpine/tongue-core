import type { Color, TextStyle } from "../style/computed.ts";
import type { ResolvedFont } from "./fonts.ts";
import { shape } from "./shape.ts";

// Inline layout: runs of styled text broken into lines. Breaks happen only at spaces, so text
// from two runs with no space between them ("Roofing</span>,") stays together.

export interface InlineRun {
  readonly text: string;
  readonly style: TextStyle;
  readonly font: ResolvedFont;
  /** Which inline element the run came from (for morph keys and ids); -1 for bare text. */
  readonly owner: number;
  /** Characters of `text` that are shown (the rest is laid out but hidden); null shows all. */
  readonly visible: number | null;
}

export interface PlacedGlyph {
  readonly glyph: number;
  readonly font: number;
  readonly size: number;
  readonly color: Color;
  /** Baseline origin relative to the paragraph's top-left. */
  readonly x: number;
  readonly y: number;
  readonly advance: number;
  readonly run: number;
  readonly char: number;
  /** Index of the word (unbreakable cluster) in the paragraph. */
  readonly word: number;
  readonly visible: boolean;
  /** Line box top and height, for selection-like rectangles. */
  readonly top: number;
  readonly bottom: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Paragraph {
  readonly width: number;
  readonly height: number;
  readonly glyphs: ReadonlyArray<PlacedGlyph>;
  readonly lineCount: number;
  /** Bounding boxes per word index. */
  readonly words: ReadonlyArray<Rect>;
  /** Bounding boxes per owner (inline element) index. */
  readonly owners: ReadonlyMap<number, Rect>;
  /** Where a caret goes after the last visible character of a run with `visible` set. */
  readonly caret: { readonly x: number; readonly top: number; readonly height: number } | null;
}

export interface ParagraphOptions {
  readonly maxWidth: number;
  readonly align: "left" | "center" | "right";
  readonly whiteSpace: "normal" | "nowrap" | "pre" | "pre-line";
  readonly ellipsis: boolean;
  /** The block's own style: sets the minimum line height (the CSS strut). */
  readonly strut: { readonly style: TextStyle; readonly font: ResolvedFont } | null;
}

type Piece =
  | { readonly kind: "word"; readonly run: number; readonly start: number; readonly text: string }
  | { readonly kind: "space"; readonly run: number; readonly start: number; readonly text: string }
  | { readonly kind: "newline"; readonly run: number };

function piecesOf(runs: ReadonlyArray<InlineRun>, whiteSpace: ParagraphOptions["whiteSpace"]): ReadonlyArray<Piece> {
  const collapse = whiteSpace === "normal" || whiteSpace === "nowrap" || whiteSpace === "pre-line";
  const keepNewlines = whiteSpace === "pre" || whiteSpace === "pre-line";
  const out: Array<Piece> = [];
  runs.forEach((run, r) => {
    const re = /(\n)|([ \t\r\f\v]+)|([^\s]+)/g;
    for (let m = re.exec(run.text); m; m = re.exec(run.text)) {
      if (m[1] !== undefined) {
        if (keepNewlines) out.push({ kind: "newline", run: r });
        else out.push({ kind: "space", run: r, start: m.index, text: " " });
      } else if (m[2] !== undefined) {
        const last = out[out.length - 1];
        if (collapse && last?.kind === "space") continue;
        out.push({ kind: "space", run: r, start: m.index, text: collapse ? " " : m[2] });
      } else if (m[3] !== undefined) {
        out.push({ kind: "word", run: r, start: m.index, text: m[3] });
      }
    }
  });
  return out;
}

interface Cluster {
  readonly pieces: ReadonlyArray<Extract<Piece, { kind: "word" }>>;
  readonly width: number;
}

type Item =
  | { readonly kind: "cluster"; readonly cluster: Cluster }
  | { readonly kind: "space"; readonly piece: Extract<Piece, { kind: "space" }>; readonly width: number }
  | { readonly kind: "newline"; readonly run: number };

interface LineMetrics {
  readonly above: number;
  readonly below: number;
}

function runMetrics(style: TextStyle, font: ResolvedFont): LineMetrics {
  const lh = style.lineHeight.kind === "multiple" ? style.lineHeight.v * style.fontSize : style.lineHeight.v;
  const ascent = font.instance.metrics.ascender * font.scale;
  const descent = -font.instance.metrics.descender * font.scale;
  const half = (lh - (ascent + descent)) / 2;
  return { above: half + ascent, below: lh - half - ascent };
}

export function layoutParagraph(runs: ReadonlyArray<InlineRun>, options: ParagraphOptions): Paragraph {
  const width = (run: number, text: string) => {
    const r = runs[run];
    return r ? shape(text, r.font, r.style.letterSpacing).width : 0;
  };
  // Group adjacent word pieces (no space between) into clusters.
  const items: Array<Item> = [];
  let pending: Array<Extract<Piece, { kind: "word" }>> = [];
  const flush = () => {
    if (pending.length === 0) return;
    items.push({ kind: "cluster", cluster: { pieces: pending, width: pending.reduce((s, p) => s + width(p.run, p.text), 0) } });
    pending = [];
  };
  for (const piece of piecesOf(runs, options.whiteSpace)) {
    if (piece.kind === "word") { pending.push(piece); continue; }
    flush();
    if (piece.kind === "space") items.push({ kind: "space", piece, width: width(piece.run, piece.text) });
    else items.push({ kind: "newline", run: piece.run });
  }
  flush();

  const wraps = options.whiteSpace === "normal" || options.whiteSpace === "pre-line";
  const lines: Array<Array<Item>> = [[]];
  let lineWidth = 0;
  let spaceBefore = 0;
  for (const item of items) {
    const line = lines[lines.length - 1] ?? [];
    if (item.kind === "newline") { lines.push([]); lineWidth = 0; spaceBefore = 0; continue; }
    if (item.kind === "space") {
      if (line.length === 0 && options.whiteSpace !== "pre") continue;
      line.push(item);
      spaceBefore += item.width;
      continue;
    }
    const fits = lineWidth + spaceBefore + item.cluster.width <= options.maxWidth + 0.01;
    if (!fits && wraps && line.some((i) => i.kind === "cluster")) {
      // Trailing spaces hang off the end of the line they leave.
      while (line.length > 0 && line[line.length - 1]?.kind === "space") line.pop();
      lines.push([item]);
      lineWidth = item.cluster.width;
      spaceBefore = 0;
      continue;
    }
    line.push(item);
    lineWidth += spaceBefore + item.cluster.width;
    spaceBefore = 0;
  }

  const strut = options.strut ? runMetrics(options.strut.style, options.strut.font) : null;
  const glyphs: Array<PlacedGlyph> = [];
  const wordRects = new Map<number, Rect>();
  const ownerRects = new Map<number, Rect>();
  const union = (map: Map<number, Rect>, key: number, r: Rect) => {
    const prev = map.get(key);
    if (!prev) { map.set(key, r); return; }
    const x = Math.min(prev.x, r.x), y = Math.min(prev.y, r.y);
    map.set(key, { x, y, w: Math.max(prev.x + prev.w, r.x + r.w) - x, h: Math.max(prev.y + prev.h, r.y + r.h) - y });
  };
  let top = 0;
  let maxLine = 0;
  let wordIndex = 0;
  let caret: Paragraph["caret"] = null;
  const ellipsize = options.ellipsis && !wraps;

  for (const line of lines) {
    while (line.length > 0 && line[line.length - 1]?.kind === "space" && options.whiteSpace !== "pre") line.pop();
    // Vertical metrics: the tallest run on the line, and never less than the strut.
    let above = strut?.above ?? 0;
    let below = strut?.below ?? 0;
    const runsOnLine = new Set<number>();
    for (const item of line) {
      if (item.kind === "cluster") item.cluster.pieces.forEach((p) => runsOnLine.add(p.run));
      else if (item.kind === "space") runsOnLine.add(item.piece.run);
    }
    for (const r of runsOnLine) {
      const run = runs[r];
      if (!run) continue;
      const m = runMetrics(run.style, run.font);
      above = Math.max(above, m.above);
      below = Math.max(below, m.below);
    }
    if (runsOnLine.size === 0 && !strut) {
      const first = runs[0];
      if (first) { const m = runMetrics(first.style, first.font); above = m.above; below = m.below; }
    }
    const baseline = top + above;
    const lineHeight = above + below;
    const lineStart = glyphs.length;
    let x = 0;
    const place = (run: number, text: string, start: number, word: number) => {
      const r = runs[run];
      if (!r) return;
      const shaped = shape(text, r.font, r.style.letterSpacing);
      for (const g of shaped.glyphs) {
        const char = start + g.index;
        glyphs.push({
          glyph: g.glyph, font: r.font.id, size: r.style.fontSize, color: r.style.color,
          x: x + g.x, y: baseline, advance: g.advance, run, char, word,
          visible: r.visible === null || char < r.visible, top, bottom: top + lineHeight,
        });
      }
      x += shaped.width;
    };
    for (const item of line) {
      if (item.kind === "space") { place(item.piece.run, item.piece.text, item.piece.start, -1); continue; }
      if (item.kind !== "cluster") continue;
      for (const p of item.cluster.pieces) place(p.run, p.text, p.start, wordIndex);
      wordIndex++;
    }
    if (ellipsize && x > options.maxWidth) {
      const last = glyphs[glyphs.length - 1];
      const run = last ? runs[last.run] : undefined;
      if (last && run) {
        const dots = shape("…", run.font, run.style.letterSpacing);
        while (glyphs.length > lineStart && (glyphs[glyphs.length - 1]?.x ?? 0) + (glyphs[glyphs.length - 1]?.advance ?? 0) > options.maxWidth - dots.width) glyphs.pop();
        const end = glyphs[glyphs.length - 1];
        x = end ? end.x + end.advance : 0;
        const dot = dots.glyphs[0];
        if (dot) glyphs.push({ ...last, glyph: dot.glyph, x, advance: dots.width, char: last.char, word: last.word });
        x += dots.width;
      }
    }
    // Horizontal alignment within the available width.
    const free = Number.isFinite(options.maxWidth) ? options.maxWidth - x : 0;
    const shift = options.align === "center" ? free / 2 : options.align === "right" ? free : 0;
    for (let i = lineStart; i < glyphs.length; i++) {
      const g = glyphs[i];
      if (!g) continue;
      const moved = shift === 0 ? g : { ...g, x: g.x + shift };
      glyphs[i] = moved;
      const box = { x: moved.x, y: top, w: moved.advance, h: lineHeight };
      if (moved.word >= 0) union(wordRects, moved.word, box);
      const owner = runs[moved.run]?.owner ?? -1;
      if (owner >= 0) union(ownerRects, owner, box);
      if (runs[moved.run]?.visible !== null && moved.visible) caret = { x: moved.x + moved.advance, top, height: lineHeight };
    }
    if (caret === null && runs.some((r) => r.visible !== null)) caret = { x: shift, top, height: lineHeight };
    maxLine = Math.max(maxLine, x);
    top += lineHeight;
  }
  const words: Array<Rect> = [];
  for (let i = 0; i < wordIndex; i++) words.push(wordRects.get(i) ?? { x: 0, y: 0, w: 0, h: 0 });
  return { width: maxLine, height: top, glyphs, lineCount: lines.length, words, owners: ownerRects, caret };
}

/** The widest unbreakable word: the paragraph's min-content width. */
export function minContentWidth(runs: ReadonlyArray<InlineRun>, whiteSpace: ParagraphOptions["whiteSpace"]): number {
  if (whiteSpace === "nowrap" || whiteSpace === "pre") return layoutParagraph(runs, { maxWidth: Infinity, align: "left", whiteSpace, ellipsis: false, strut: null }).width;
  const p = layoutParagraph(runs, { maxWidth: 0, align: "left", whiteSpace, ellipsis: false, strut: null });
  return p.words.reduce((m, w) => Math.max(m, w.w), 0);
}
