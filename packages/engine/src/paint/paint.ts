import { composePose, full, rest, type FullPose } from "@tongue-core/film/model";
import { cos, lerp, radians, sin } from "@tongue-core/film/model";
import type { LBox } from "../layout/layout.ts";
import type { BackgroundLayer, Color, Computed, Dim, Override, Shadow, Side } from "../style/computed.ts";
import type { PathVerb } from "../text/font-types.ts";
import type { PlacedGlyph as LaidGlyph } from "../text/paragraph.ts";
import { about, apply, bounds, fitRect, identity, inflate, lerpRect, mul, ontoQuad, perspective, scaleOf, translate, union, type Point } from "./geometry.ts";
import type { Affine, DisplayList, Homography, LayerEffects, Paint, Radii, Rect, Rgba } from "./list.ts";
import { strokeOutline } from "./stroke.ts";
import { screenGlyphs, type SceneFrame, type ScreenGlyph, type Target, type Travel } from "../evaluate/scene-frame.ts";
import type { Box, Picture, Run } from "../evaluate/tree.ts";

// Turns laid-out scenes into display-list ops. Positions are in stage pixels; `m` transforms
// map stage pixels to surface pixels (device = design screen × render scale).

export interface Resources {
  imageId(picture: Picture): number;
  imageSize(picture: Picture): { readonly width: number; readonly height: number };
  useGlyph(font: number, glyph: number): void;
}

export interface PaintHooks {
  /** Asked before a keyed box (or keyed inline text) is painted. Return true when it was handled
   *  elsewhere (skipped, or drawn by a morph pair in its place). */
  readonly keyed?: (key: string, lb: LBox, owner: number) => boolean;
  /** Extra pose for the stage's direct children, by index (transition presets). */
  readonly stagePose?: (index: number) => FullPose;
  /** Opacity for the stage's own background and decoration. */
  readonly stageAlpha?: number;
}

export const premul = (c: Color, alpha = 1): Rgba => {
  const a = c.a * alpha;
  return { r: c.r * a, g: c.g * a, b: c.b * a, a };
};
export const mixColor = (a: Color, b: Color, t: number): Color => {
  // Mix in premultiplied space so fading to transparent does not darken.
  const pa = premul(a), pb = premul(b);
  const alpha = lerp(pa.a, pb.a, t);
  if (alpha <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  return { r: lerp(pa.r, pb.r, t) / alpha, g: lerp(pa.g, pb.g, t) / alpha, b: lerp(pa.b, pb.b, t) / alpha, a: alpha };
};

const dimPx = (d: Dim, base: number) => (d.kind === "px" ? d.v : d.kind === "pct" ? (base * d.v) / 100 : 0);

export function radiiOf(s: Computed, w: number, h: number): Radii {
  const base = Math.min(w, h);
  const r = s.radius.map((d) => Math.min(dimPx(d, base), base / 2));
  return { tl: r[0] ?? 0, tr: r[1] ?? 0, br: r[2] ?? 0, bl: r[3] ?? 0 };
}

const rectOf = (lb: LBox): Rect => ({ x: lb.x, y: lb.y, w: lb.w, h: lb.h });

/** Everything a box draws, including shadows and overflowing children, in stage pixels. */
const extents = new WeakMap<LBox, Rect>();
export function extentOf(lb: LBox): Rect {
  const hit = extents.get(lb);
  if (hit) return hit;
  let r: Rect = rectOf(lb);
  for (const s of lb.box.style.shadows) if (!s.inset) r = union(r, inflate({ x: lb.x + s.x - s.spread, y: lb.y + s.y - s.spread, w: lb.w + 2 * s.spread, h: lb.h + 2 * s.spread }, s.blur * 1.5));
  if (lb.text) {
    const text = { x: lb.text.x, y: lb.text.y, w: lb.text.paragraph.width, h: lb.text.paragraph.height };
    r = union(r, text);
    if (lb.box.content.kind === "text") for (const run of lb.box.content.runs) for (const s of run.style.shadows) r = union(r, inflate({ ...text, x: text.x + s.x, y: text.y + s.y }, s.blur * 1.5));
  }
  if (!lb.box.style.overflowHidden) for (const c of lb.children) r = union(r, extentOf(c));
  extents.set(lb, r);
  return r;
}

export interface Look {
  readonly background: ReadonlyArray<BackgroundLayer>;
  readonly radii: Radii;
  readonly shadows: ReadonlyArray<Shadow>;
  readonly border: Computed["border"];
}

export function lookOf(lb: LBox, hover: number, press: number): Look {
  const s = lb.box.style;
  const tint = (layers: ReadonlyArray<BackgroundLayer>, o: Override | null, amount: number): ReadonlyArray<BackgroundLayer> => {
    if (!o?.background || amount <= 0) return layers;
    const target = o.background;
    const first = layers[layers.length - 1];
    if (first?.kind === "color") return [...layers.slice(0, -1), { kind: "color", color: mixColor(first.color, target, amount) }];
    return [...layers, { kind: "color", color: { ...target, a: target.a * amount } }];
  };
  const tintBorder = (border: Computed["border"], o: Override | null, amount: number): Computed["border"] => {
    const c = o?.borderColor;
    if (!c || amount <= 0) return border;
    const side = (x: Side): Side => ({ width: x.width, color: mixColor(x.color, c, amount) });
    return [side(border[0]), side(border[1]), side(border[2]), side(border[3])];
  };
  return {
    background: tint(tint(s.background, lb.box.hovered, hover), lb.box.pressed, press),
    radii: radiiOf(s, lb.w, lb.h),
    shadows: s.shadows,
    border: tintBorder(tintBorder(s.border, lb.box.hovered, hover), lb.box.pressed, press),
  };
}

export class Painter {
  private current: Affine | null = null;
  /** Keyed elements travelling to a new place are lifted above the scene and drawn last. */
  private lifted: Array<() => void> | null = null;
  /** Screen → surface for the scene being painted (render scale, plus any whole-scene move). */
  private screenBase: Affine;
  /** The camera the children now being painted share (their parent's `perspective`), in surface pixels. */
  private view: { readonly depth: number; readonly vanish: Point } | null = null;

  constructor(readonly list: DisplayList, readonly res: Resources, readonly device: Affine) {
    this.screenBase = device;
  }

  private setTransform(m: Affine) {
    const c = this.current;
    if (c && c.a === m.a && c.b === m.b && c.c === m.c && c.d === m.d && c.e === m.e && c.f === m.f) return;
    this.list.transform(m);
    this.current = m;
  }

  /** The stage → surface transform for a scene (camera, then render scale). */
  cameraOf(sf: SceneFrame, outer: Affine = identity): Affine {
    return mul(outer, mul(this.device, sf.camera));
  }

  /** Paints a whole scene; `outer` moves the whole picture in screen space (transitions). */
  scene(sf: SceneFrame, hooks: PaintHooks = {}, outer: Affine = identity): void {
    this.screenBase = mul(outer, this.device);
    const cam = this.cameraOf(sf, outer);
    const root = sf.layout;
    const alpha = hooks.stageAlpha ?? 1;
    if (alpha > 0.001) {
      if (alpha < 0.999) this.layer(this.surfaceRect(), { opacity: alpha, brightness: 1, saturate: 1, blur: 0 });
      this.decorate(root, cam, lookOf(root, 0, 0));
      if (alpha < 0.999) this.list.popLayer();
    }
    const lifted: Array<() => void> = [];
    this.lifted = lifted;
    this.children(sf, root, cam, cam, hooks, hooks.stagePose);
    this.lifted = null;
    for (const draw of lifted) draw();
    this.pointer(sf, cam);
  }

  surfaceRect(): Rect {
    return { x: 0, y: 0, w: this.list.width, h: this.list.height };
  }

  layer(bounds: Rect, effects: LayerEffects) {
    this.list.pushLayer(bounds, effects);
    this.current = null;
  }

  /** Paints children in z order; `childPose` adds a pose per child index (transition presets). */
  children(sf: SceneFrame, lb: LBox, m: Affine, cam: Affine, hooks: PaintHooks, childPose?: (index: number) => FullPose): void {
    const order = lb.children.map((c, i) => ({ c, i })).sort((x, y) => x.c.box.style.zIndex - y.c.box.style.zIndex || x.i - y.i);
    for (const { c, i } of order) this.box(sf, c, m, cam, hooks, childPose ? childPose(i) : rest);
  }

  /** Paints one box and its subtree. `m` maps stage to surface for this box (it includes any
   *  mapping from ancestors); `cam` is the scene's plain camera, for travelling keyed boxes. */
  box(sf: SceneFrame, lb: LBox, m: Affine, cam: Affine, hooks: PaintHooks, extra: FullPose = rest): void {
    const b = lb.box;
    if (b.morph && hooks.keyed?.(b.morph, lb, -1)) return;
    let base = b.screen ? this.screenBase : m;
    // A keyed box changing place inside a scene travels from where it was (Show morphFrames).
    const travel = b.morph ? sf.travel.get(b.morph) : undefined;
    const target = b.morph ? sf.targets.get(b.morph) : undefined;
    const hover = sf.hover.get(b) ?? 0, press = sf.press.get(b) ?? 0;
    const pose = composePose(composePose(b.pose, extra), this.interactionPose(b, hover, press));
    if (travel && target && travel.t < 1) {
      const moving = mul(this.screenBase, mul(fitRect(target.screen, lerpRect(travel.from, target.screen, travel.t)), sf.camera));
      const glyphs = this.glyphTravel(sf, target, travel);
      const draw = glyphs ?? (() => this.paintWith(sf, lb, moving, cam, hooks, pose, lookOf(lb, hover, press), "full"));
      if (this.lifted) this.lifted.push(draw);
      else draw();
      return;
    }
    this.paintWith(sf, lb, base, cam, hooks, pose, lookOf(lb, hover, press), "full");
  }

  private interactionPose(b: Box, hover: number, press: number): FullPose {
    const scale = lerp(1, b.hovered?.scale ?? 1, hover) * lerp(1, b.pressed?.scale ?? 1, press);
    const y = lerp(0, b.hovered?.y ?? 0, hover) + lerp(0, b.pressed?.y ?? 0, press);
    const opacity = lerp(1, b.hovered?.opacity ?? 1, hover) * lerp(1, b.pressed?.opacity ?? 1, press);
    return scale === 1 && y === 0 && opacity === 1 ? rest : full({ scale, y, opacity });
  }

  /** Paints a box with a pose. `part` limits it to its decoration or its content (morph pairs
   *  draw those separately). */
  paintWith(sf: SceneFrame, lb: LBox, base: Affine, cam: Affine, hooks: PaintHooks, pose: FullPose, look: Look, part: "full" | "content"): void {
    const s = lb.box.style;
    const t = s.transform;
    const scale = t.scale * pose.scale;
    const rotate = t.rotate + pose.rotate;
    const turn = t.turn + pose.turn, tilt = t.tilt + pose.tilt;
    const opacity = s.opacity * pose.opacity;
    if (opacity <= 0.002) return;
    // Perspective reaches only direct children: this element uses its parent's, and its own
    // descendants start without one.
    const view = this.view;
    this.view = null;
    const blur = s.blur + pose.blur;
    const brightness = s.brightness * pose.brightness;
    const cx = lb.x + lb.w / 2, cy = lb.y + lb.h / 2;
    const ox = lb.x + lb.w * t.origin[0], oy = lb.y + lb.h * t.origin[1];
    const local = mul(about(ox, oy, scale, rotate), translate(t.x + pose.x, t.y + pose.y));
    const corners = lb.box.corners;
    // A mapped element is drawn at the corner of its layer, wherever layout put it, then warped.
    const moved = mul(base, local);
    const source = corners ? bounds(moved, rectOf(lb)) : null;
    const m = source ? mul(translate(-source.x, -source.y), moved) : moved;
    const onto = corners && source ? ontoQuad({ ...source, x: 0, y: 0 }, corners.map(([x, y]) => apply(base, x, y))) : null;
    if (corners && !onto) { this.view = view; return; }
    const flat = turn === 0 && tilt === 0 && !corners;
    const layered = opacity < 0.998 || blur > 0.01 || Math.abs(brightness - 1) > 0.001 || Math.abs(s.saturate - 1) > 0.001 || Math.abs(s.contrast - 1) > 0.001 || s.hueRotate !== 0 || s.blend !== "normal" || !flat;
    const k = scaleOf(m);
    if (layered) {
      const area = inflate(bounds(m, extentOf(lb)), blur * 3 * k + 2);
      this.layer(area, { opacity, brightness, saturate: s.saturate, blur: blur * k, contrast: s.contrast, hue: s.hueRotate === 0 ? undefined : { cos: cos(radians(s.hueRotate)), sin: sin(radians(s.hueRotate)) }, blend: s.blend });
    }
    const iris = pose.iris < 0.999;
    if (iris) {
      const d = Math.sqrt(lb.w * lb.w + lb.h * lb.h) * pose.iris;
      this.setTransform(m);
      this.list.pushClip({ x: cx - d / 2, y: cy - d / 2, w: d, h: d }, d / 2);
    }
    if (part === "full") this.decorate(lb, m, look);
    this.content(sf, lb, m, cam, hooks);
    if (iris) this.list.popClip();
    this.view = view;
    if (layered) {
      if (onto) this.list.popLayer(onto);
      else if (flat) this.list.popLayer();
      else {
        const box = bounds(m, rectOf(lb));
        const custom = view !== null || t.origin[0] !== 0.5 || t.origin[1] !== 0.5;
        this.list.popLayer(custom ? perspective(box, turn, tilt, view?.depth ?? 1800 * k, apply(m, ox, oy), view?.vanish) : perspective(box, turn, tilt, 1800 * k));
      }
      this.current = null;
    }
  }

  decorate(lb: LBox, m: Affine, look: Look, alpha = 1): void {
    this.decorateRect(rectOf(lb), m, look, alpha);
  }

  decorateRect(rect: Rect, m: Affine, look: Look, alpha = 1): void {
    this.setTransform(m);
    for (const sh of look.shadows) {
      if (sh.color.a <= 0 || sh.inset) continue;
      const r = { x: rect.x + sh.x - sh.spread, y: rect.y + sh.y - sh.spread, w: rect.w + 2 * sh.spread, h: rect.h + 2 * sh.spread };
      this.list.shadowRRect(r, Math.max(0, (look.radii.tl + look.radii.tr + look.radii.br + look.radii.bl) / 4 + sh.spread), Math.max(0.01, sh.blur / 2), premul(sh.color, alpha));
    }
    for (const layer of look.background) {
      const paint = this.paintOf(layer, rect, alpha);
      if (paint) this.list.fillRRect(rect, look.radii, paint);
    }
    for (const sh of look.shadows) if (sh.inset && sh.color.a > 0) this.insetShadow(rect, m, look.radii, sh, alpha);
    this.setTransform(m);
    const [top, right, bottom, left] = look.border;
    const uniform = top.width === right.width && top.width === bottom.width && top.width === left.width &&
      [right, bottom, left].every((x) => x.color.r === top.color.r && x.color.g === top.color.g && x.color.b === top.color.b && x.color.a === top.color.a);
    if (uniform && top.width > 0 && top.color.a > 0) this.list.strokeRRect(rect, look.radii, top.width, { kind: "solid", color: premul(top.color, alpha) });
    else if (!uniform) {
      const sides: ReadonlyArray<readonly [typeof top, Rect]> = [
        [top, { x: rect.x, y: rect.y, w: rect.w, h: top.width }],
        [bottom, { x: rect.x, y: rect.y + rect.h - bottom.width, w: rect.w, h: bottom.width }],
        [left, { x: rect.x, y: rect.y, w: left.width, h: rect.h }],
        [right, { x: rect.x + rect.w - right.width, y: rect.y, w: right.width, h: rect.h }],
      ];
      for (const [side, r] of sides) if (side.width > 0 && side.color.a > 0) this.list.fillRRect(r, { tl: 0, tr: 0, br: 0, bl: 0 }, { kind: "solid", color: premul(side.color, alpha) });
    }
  }

  /** A shadow cast inside a box: everything outside the box's shape, shifted and blurred, seen
   *  through the box. */
  private insetShadow(rect: Rect, m: Affine, radii: Radii, sh: Shadow, alpha: number): void {
    const k = scaleOf(m);
    const sigma = sh.blur / 2;
    const reach = sigma * 3 + Math.abs(sh.x) + Math.abs(sh.y) + Math.abs(sh.spread) + 2;
    const outer = inflate(rect, reach);
    const hole = { x: rect.x + sh.x + sh.spread, y: rect.y + sh.y + sh.spread, w: Math.max(0, rect.w - 2 * sh.spread), h: Math.max(0, rect.h - 2 * sh.spread) };
    const verbs: ReadonlyArray<PathVerb> = [
      { kind: "move", x: outer.x, y: outer.y },
      { kind: "line", x: outer.x + outer.w, y: outer.y },
      { kind: "line", x: outer.x + outer.w, y: outer.y + outer.h },
      { kind: "line", x: outer.x, y: outer.y + outer.h },
      { kind: "close" },
      ...rrectVerbs(hole, radii, -sh.spread),
    ];
    this.setTransform(m);
    this.list.pushClip(rect, radii.tl);
    this.layer(inflate(bounds(m, rect), reach * k), { opacity: 1, brightness: 1, saturate: 1, blur: sigma * k });
    this.setTransform(m);
    this.list.fillPath(verbs, "evenodd", { kind: "solid", color: premul(sh.color, alpha) });
    this.popLayer();
    this.setTransform(m);
    this.list.popClip();
  }

  private paintOf(layer: BackgroundLayer, r: Rect, alpha: number): Paint | null {
    if (layer.kind === "color") return layer.color.a <= 0 ? null : { kind: "solid", color: premul(layer.color, alpha) };
    const stops = layer.stops.map((st) => ({ offset: st.offset, color: premul(st.color, alpha) }));
    if (layer.kind === "linear") {
      // CSS: 0deg points up, 90deg right; the gradient line spans the box's projection.
      const a = radians(layer.angle);
      const dx = sin(a), dy = -cos(a);
      const half = (Math.abs(r.w * dx) + Math.abs(r.h * dy)) / 2;
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      return { kind: "linear", x0: cx - dx * half, y0: cy - dy * half, x1: cx + dx * half, y1: cy + dy * half, stops };
    }
    const px = r.x + r.w * layer.at[0], py = r.y + r.h * layer.at[1];
    const fx = Math.max(px - r.x, r.x + r.w - px), fy = Math.max(py - r.y, r.y + r.h - py);
    if (layer.circle) {
      const radius = Math.sqrt(fx * fx + fy * fy);
      return { kind: "radial", cx: px, cy: py, rx: radius, ry: radius, stops };
    }
    // CSS's farthest-corner ellipse keeps the closest-side aspect, scaled to reach the corner.
    return { kind: "radial", cx: px, cy: py, rx: fx * Math.SQRT2, ry: fy * Math.SQRT2, stops };
  }

  /** Identical text moving to a new place: each glyph flies from where it was to where it is
   *  going, resizing on the way (so text re-wraps smoothly). Null when the text differs. */
  private glyphTravel(sf: SceneFrame, target: Target, travel: Travel): (() => void) | null {
    const to = screenGlyphs(sf, target);
    if (to.length === 0 || to.length !== travel.glyphs.length || !to.every((g, i) => g.glyph === travel.glyphs[i]?.glyph)) return null;
    return () => this.morphGlyphs(travel.glyphs, to, travel.t);
  }

  morphGlyphs(from: ReadonlyArray<ScreenGlyph>, to: ReadonlyArray<ScreenGlyph>, t: number, alpha = 1): void {
    from.forEach((a, i) => {
      const b = to[i];
      if (!b) return;
      const x = lerp(a.x, b.x, t), y = lerp(a.y, b.y, t), size = lerp(a.size, b.size, t);
      const color = mixColor(a.color, b.color, t);
      if (a.font === b.font) this.glyphAt(b.font, b.glyph, x, y, size, color, alpha);
      else {
        this.glyphAt(a.font, a.glyph, x, y, size, color, (1 - t) * alpha);
        this.glyphAt(b.font, b.glyph, x, y, size, color, t * alpha);
      }
    });
  }

  /** The surface transform for screen-space drawing in the current scene. */
  get screen(): Affine {
    return this.screenBase;
  }

  /** A box's own content (text, image or vector), without children or decoration. */
  ownContent(sf: SceneFrame, lb: LBox, m: Affine, cam: Affine, hooks: PaintHooks): void {
    const c = lb.box.content;
    if (c.kind === "image") this.image(lb, m, c.picture);
    else if (c.kind === "svg") this.svg(lb, m);
    else if (c.kind === "text") this.text(sf, lb, m, cam, hooks);
  }

  /** One glyph at a screen position and size (glyph morphs between scenes). */
  glyphAt(font: number, glyph: number, x: number, y: number, size: number, color: Color, alpha: number): void {
    this.setTransform(this.screenBase);
    this.res.useGlyph(font, glyph);
    this.list.glyphs(font, size, premul(color, alpha), [{ glyph, x, y }]);
  }

  /** Clips what follows to a rectangle of the surface, in surface pixels (wipe transitions). */
  clipSurface(rect: Rect): void {
    this.setTransform(identity);
    this.list.pushClip(rect, 0);
  }

  unclip(): void {
    this.list.popClip();
  }

  /** Fills a rect of stage pixels with a paint (transitions). */
  fillStage(rect: Rect, paint: Paint): void {
    this.setTransform(this.device);
    this.list.fillRRect(rect, { tl: 0, tr: 0, br: 0, bl: 0 }, paint);
  }

  popMask(invert: boolean): void {
    this.list.popMask(invert);
    this.current = null;
  }

  popLayer(projective?: Homography): void {
    if (projective) this.list.popLayer(projective);
    else this.list.popLayer();
    this.current = null;
  }

  content(sf: SceneFrame, lb: LBox, m: Affine, cam: Affine, hooks: PaintHooks): void {
    const b = lb.box;
    const c = b.content;
    if (c.kind === "image") { this.image(lb, m, c.picture); return; }
    if (c.kind === "svg") { this.svg(lb, m); return; }
    if (c.kind === "text") { this.text(sf, lb, m, cam, hooks); return; }
    const clip = b.style.overflowHidden || b.grow < 0.999;
    if (clip) {
      const s = b.style;
      const radii = radiiOf(s, lb.w, lb.h);
      const inner = { x: lb.x + s.border[3].width, y: lb.y + s.border[0].width, w: lb.w - s.border[1].width - s.border[3].width, h: lb.h - s.border[0].width - s.border[2].width };
      this.setTransform(m);
      this.list.pushClip(inner, Math.max(0, radii.tl - s.border[0].width));
    }
    if (b.style.perspective !== null) {
      const [fx, fy] = b.style.perspectiveOrigin;
      this.view = { depth: b.style.perspective * scaleOf(m), vanish: apply(m, lb.x + lb.w * fx, lb.y + lb.h * fy) };
    }
    if (b.group?.kind === "mask") this.maskGroup(sf, lb, m, cam, hooks, b.group.invert);
    else if (b.group?.kind === "samples") this.sampleGroup(sf, lb, m, cam, hooks);
    else this.children(sf, lb, m, cam, hooks);
    this.view = null;
    if (clip) this.list.popClip();
  }

  /** Motion blur: each sample in its own layer, added into one with its share of the weight. The
   *  layers add rather than cover, so a partly transparent trail averages correctly. */
  private sampleGroup(sf: SceneFrame, lb: LBox, m: Affine, cam: Affine, hooks: PaintHooks): void {
    const area = union(this.surfaceRect(), inflate(bounds(m, extentOf(lb)), 2));
    const weight = 1 / lb.children.length;
    this.layer(area, { opacity: 1, brightness: 1, saturate: 1, blur: 0 });
    for (const sample of lb.children) {
      this.layer(area, { opacity: weight, brightness: 1, saturate: 1, blur: 0, blend: "plus" });
      this.box(sf, sample, m, cam, hooks);
      this.popLayer();
    }
    this.popLayer();
  }

  /** The content in a layer, then the shape in another, which is multiplied into the first. Both
   *  layers span at least the whole frame: anything inside may be transformed beyond its box. */
  private maskGroup(sf: SceneFrame, lb: LBox, m: Affine, cam: Affine, hooks: PaintHooks, invert: boolean): void {
    const [content, shape] = lb.children;
    if (!content || !shape) return;
    const area = union(this.surfaceRect(), inflate(bounds(m, extentOf(lb)), 2));
    const plain = { opacity: 1, brightness: 1, saturate: 1, blur: 0 };
    // Keyed elements inside can't travel out from under the mask.
    const lifted = this.lifted;
    this.lifted = null;
    this.layer(area, plain);
    this.box(sf, content, m, cam, hooks);
    this.layer(area, plain);
    this.box(sf, shape, m, cam, hooks);
    this.list.popMask(invert);
    this.current = null;
    this.popLayer();
    this.lifted = lifted;
  }

  image(lb: LBox, m: Affine, picture: Picture, alpha = 1): void {
    const s = lb.box.style;
    const box = { x: lb.x + s.padding[3] + s.border[3].width, y: lb.y + s.padding[0] + s.border[0].width, w: lb.w - s.padding[1] - s.padding[3] - s.border[1].width - s.border[3].width, h: lb.h - s.padding[0] - s.padding[2] - s.border[0].width - s.border[2].width };
    this.imageRect(picture, box, m, s.objectFit, s.objectPosition, radiiOf(s, lb.w, lb.h).tl, alpha);
  }

  imageRect(picture: Picture, box: Rect, m: Affine, fit: Computed["objectFit"], pos: readonly [number, number], radius: number, alpha: number): void {
    const { src, dst } = fitImage(this.res.imageSize(picture), box, fit, pos);
    this.setTransform(m);
    this.list.image(this.res.imageId(picture), src, dst, radius, alpha);
  }

  svg(lb: LBox, m: Affine, alpha = 1): void {
    if (lb.box.content.kind !== "svg") return;
    const [vx, vy, vw, vh] = lb.box.content.view;
    const s = lb.box.style;
    const box = { x: lb.x + s.padding[3], y: lb.y + s.padding[0], w: lb.w - s.padding[1] - s.padding[3], h: lb.h - s.padding[0] - s.padding[2] };
    const k = Math.min(box.w / vw, box.h / vh);
    const view = mul(translate(box.x + (box.w - vw * k) / 2, box.y + (box.h - vh * k) / 2), mul({ a: k, b: 0, c: 0, d: k, e: 0, f: 0 }, translate(-vx, -vy)));
    const full = mul(m, view);
    this.setTransform(full);
    for (const p of lb.box.content.paths) {
      if (p.fill) this.list.fillPath(p.verbs, p.rule, { kind: "solid", color: premul(p.fill, alpha) });
      if (!p.stroke) continue;
      const outline = strokeOutline(p.verbs, p.stroke, scaleOf(full));
      if (outline.length > 0) this.list.fillPath(outline, "nonzero", { kind: "solid", color: premul(p.stroke.color, alpha) });
    }
  }

  /** Paragraph text: glyph runs, Say words (each with its own pose) and the caret. */
  private text(sf: SceneFrame, lb: LBox, m: Affine, cam: Affine, hooks: PaintHooks): void {
    const c = lb.box.content;
    if (c.kind !== "text" || !lb.text) return;
    const laid = lb.text;
    const skip = new Set<number>();
    c.owners.forEach((o, i) => {
      if (o.morph && hooks.keyed?.(o.morph, lb, i)) skip.add(i);
    });
    const color = this.textColor(sf, lb);
    const travelling = new Set<number>();
    c.owners.forEach((o, i) => {
      const tr = o.morph ? sf.travel.get(o.morph) : undefined;
      if (tr && tr.t < 1) travelling.add(i);
    });
    const ownerOf = (g: LaidGlyph) => c.runs[g.run]?.owner ?? -1;
    const visible = laid.paragraph.glyphs.filter((g) => g.visible && !skip.has(ownerOf(g)) && !travelling.has(ownerOf(g)));
    if (c.say) {
      const say = c.say;
      const words = new Map<number, Array<LaidGlyph>>();
      for (const g of visible) if (g.word >= 0) words.set(g.word, [...(words.get(g.word) ?? []), g]);
      for (const [index, glyphs] of words) {
        const pose = say.words[index] ?? rest;
        const r = laid.paragraph.words[index];
        if (!r || pose.opacity <= 0.002) continue;
        const wr = { x: laid.x + r.x, y: laid.y + r.y, w: r.w, h: r.h };
        const wm = mul(m, mul(about(wr.x + wr.w / 2, wr.y + wr.h / 2, pose.scale, pose.rotate), translate(pose.x, pose.y)));
        const layered = pose.opacity < 0.998 || pose.blur > 0.01;
        if (layered) this.layer(inflate(bounds(wm, wr), pose.blur * 3 * scaleOf(wm) + wr.h * 0.3), { opacity: pose.opacity, brightness: 1, saturate: 1, blur: pose.blur * scaleOf(wm) });
        this.textShadows(c.runs, glyphs, laid.x, laid.y, wm, wr);
        this.glyphs(glyphs, laid.x, laid.y, wm, color, 1);
        if (layered) { this.list.popLayer(); this.current = null; }
      }
    } else {
      this.textShadows(c.runs, visible, laid.x, laid.y, m, { x: laid.x, y: laid.y, w: laid.paragraph.width, h: laid.paragraph.height });
      this.glyphs(visible, laid.x, laid.y, m, color, 1);
    }
    // Keyed text moving to a new place inside the scene draws at its travelling position.
    c.owners.forEach((o, i) => {
      const tr = o.morph ? sf.travel.get(o.morph) : undefined;
      const target = o.morph ? sf.targets.get(o.morph) : undefined;
      if (!tr || !target || skip.has(i) || tr.t >= 1) return;
      const tm = mul(this.screenBase, mul(fitRect(target.screen, lerpRect(tr.from, target.screen, tr.t)), sf.camera));
      void cam;
      const draw = this.glyphTravel(sf, target, tr) ?? (() => this.glyphs(laid.paragraph.glyphs.filter((g) => g.visible && c.runs[g.run]?.owner === i), laid.x, laid.y, tm, color, 1));
      if (this.lifted) this.lifted.push(draw);
      else draw();
    });
    const caret = laid.paragraph.caret;
    if (c.caret && caret && c.caret.opacity > 0) {
      this.setTransform(m);
      const h = caret.height * 0.72;
      this.list.fillRRect({ x: laid.x + caret.x + 1, y: laid.y + caret.top + (caret.height - h) / 2, w: 2.4, h }, { tl: 1, tr: 1, br: 1, bl: 1 }, { kind: "solid", color: premul(c.caret.color, c.caret.opacity) });
    }
  }

  textColor(sf: SceneFrame, lb: LBox): ((g: LaidGlyph) => Color) {
    const b = lb.box;
    const hover = sf.hover.get(b) ?? 0, press = sf.press.get(b) ?? 0;
    const hc = b.hovered?.color ?? null, pc = b.pressed?.color ?? null;
    return (g) => {
      let col = g.color;
      if (hc && hover > 0) col = mixColor(col, hc, hover);
      if (pc && press > 0) col = mixColor(col, pc, press);
      return col;
    };
  }

  /** Text shadows, each run's own, the last listed lowest (as in CSS). */
  private textShadows(runs: ReadonlyArray<Run>, list: ReadonlyArray<LaidGlyph>, ox: number, oy: number, m: Affine, box: Rect): void {
    runs.forEach((run, index) => {
      if (run.style.shadows.length === 0) return;
      const glyphs = list.filter((g) => g.run === index);
      if (glyphs.length === 0) return;
      const size = run.style.fontSize;
      for (const sh of [...run.style.shadows].reverse()) {
        if (sh.color.a <= 0) continue;
        const moved = mul(m, translate(sh.x, sh.y));
        const k = scaleOf(moved);
        const sigma = sh.blur / 2;
        const layered = sigma > 0.05;
        // Glyphs reach past their line boxes, so the layer allows for a font size all round.
        if (layered) this.layer(inflate(bounds(moved, box), size * k + sigma * 3 * k + 2), { opacity: 1, brightness: 1, saturate: 1, blur: sigma * k });
        this.glyphs(glyphs, ox, oy, moved, () => sh.color, 1);
        if (layered) this.popLayer();
      }
    });
  }

  /** Draws glyphs (positions relative to a paragraph origin), batching runs that share a font,
   *  size and color. */
  glyphs(list: ReadonlyArray<LaidGlyph>, ox: number, oy: number, m: Affine, color: (g: LaidGlyph) => Color, alpha: number): void {
    if (list.length === 0) return;
    this.setTransform(m);
    let batch: Array<{ readonly glyph: number; readonly x: number; readonly y: number }> = [];
    let key = "";
    let head: LaidGlyph | null = null;
    let headColor: Color | null = null;
    const flush = () => {
      if (head && headColor && batch.length > 0) this.list.glyphs(head.font, head.size, premul(headColor, alpha), batch);
      batch = [];
    };
    for (const g of list) {
      const col = color(g);
      const k = `${g.font}|${g.size}|${col.r}|${col.g}|${col.b}|${col.a}`;
      if (k !== key) { flush(); key = k; head = g; headColor = col; }
      this.res.useGlyph(g.font, g.glyph);
      batch.push({ glyph: g.glyph, x: ox + g.x, y: oy + g.y });
    }
    flush();
  }

  /** The mouse pointer: a classic arrow with a white edge and a soft shadow. */
  private pointer(sf: SceneFrame, cam: Affine): void {
    const p = sf.pointer;
    if (!p) return;
    const size = 34 * (1 - 0.14 * p.press);
    const at = mul(cam, mul(translate(p.x, p.y), { a: size, b: 0, c: 0, d: size, e: 0, f: 0 }));
    const outline = arrow(0.0);
    this.setTransform(mul(at, translate(0.03, 0.05)));
    this.list.fillPath(outline, "nonzero", { kind: "solid", color: { r: 0, g: 0, b: 0, a: 0.22 } });
    this.setTransform(at);
    this.list.fillPath(outline, "nonzero", { kind: "solid", color: { r: 1, g: 1, b: 1, a: 1 } });
    this.list.fillPath(arrow(0.075), "nonzero", { kind: "solid", color: { r: 0.06, g: 0.06, b: 0.07, a: 1 } });
  }

  /** Where a box's own point lands on the surface, for hooks that need screen positions. */
  static point(m: Affine, x: number, y: number) {
    return apply(m, x, y);
  }
}

/** A rounded rect as path verbs. Corner radii follow the shape as it grows or shrinks by `grow`. */
function rrectVerbs(r: Rect, radii: Radii, grow: number): ReadonlyArray<PathVerb> {
  const fit = Math.min(r.w, r.h) / 2;
  const at = (v: number) => Math.min(fit, Math.max(0, v + grow));
  const [tl, tr, br, bl] = [at(radii.tl), at(radii.tr), at(radii.br), at(radii.bl)];
  // A quarter circle as one cubic.
  const K = 1 - 0.5522847498;
  const [x0, y0, x1, y1] = [r.x, r.y, r.x + r.w, r.y + r.h];
  return [
    { kind: "move", x: x0 + tl, y: y0 },
    { kind: "line", x: x1 - tr, y: y0 },
    { kind: "cubic", c1x: x1 - tr * K, c1y: y0, c2x: x1, c2y: y0 + tr * K, x: x1, y: y0 + tr },
    { kind: "line", x: x1, y: y1 - br },
    { kind: "cubic", c1x: x1, c1y: y1 - br * K, c2x: x1 - br * K, c2y: y1, x: x1 - br, y: y1 },
    { kind: "line", x: x0 + bl, y: y1 },
    { kind: "cubic", c1x: x0 + bl * K, c1y: y1, c2x: x0, c2y: y1 - bl * K, x: x0, y: y1 - bl },
    { kind: "line", x: x0, y: y0 + tl },
    { kind: "cubic", c1x: x0, c1y: y0 + tl * K, c2x: x0 + tl * K, c2y: y0, x: x0 + tl, y: y0 },
    { kind: "close" },
  ];
}

/** An arrow cursor in a unit box, inset by `inset` for the dark inner shape. */
function arrow(inset: number): ReadonlyArray<PathVerb> {
  const pts: ReadonlyArray<readonly [number, number]> = inset === 0
    ? [[0, 0], [0, 0.78], [0.19, 0.6], [0.32, 0.9], [0.45, 0.85], [0.33, 0.56], [0.58, 0.56]]
    : [[0.06, 0.13], [0.06, 0.62], [0.2, 0.49], [0.34, 0.79], [0.39, 0.77], [0.25, 0.47], [0.43, 0.47]];
  const verbs: Array<PathVerb> = pts.map(([x, y], i): PathVerb => (i === 0 ? { kind: "move", x, y } : { kind: "line", x, y }));
  verbs.push({ kind: "close" });
  return verbs;
}

/** Source and destination rects for object-fit. */
export function fitImage(size: { readonly width: number; readonly height: number }, box: Rect, fit: Computed["objectFit"], pos: readonly [number, number]): { readonly src: Rect; readonly dst: Rect } {
  const iw = size.width, ih = size.height;
  if (fit === "fill" || iw === 0 || ih === 0) return { src: { x: 0, y: 0, w: iw, h: ih }, dst: box };
  if (fit === "cover") {
    const k = Math.max(box.w / iw, box.h / ih);
    const sw = box.w / k, sh = box.h / k;
    return { src: { x: (iw - sw) * pos[0], y: (ih - sh) * pos[1], w: sw, h: sh }, dst: box };
  }
  const k = Math.min(box.w / iw, box.h / ih);
  const dw = iw * k, dh = ih * k;
  return { src: { x: 0, y: 0, w: iw, h: ih }, dst: { x: box.x + (box.w - dw) * pos[0], y: box.y + (box.h - dh) * pos[1], w: dw, h: dh } };
}
