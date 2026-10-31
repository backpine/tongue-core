import { smooth } from "@tongue-core/film/model";
import { lerp, PI, sin } from "@tongue-core/film/model";
import { enterPose, enterSpec, exitPose, exitSpec, isRest, type EnterPreset, type ExitPreset } from "@tongue-core/film/model";
import type { Side } from "../style/computed.ts";
import { about, bounds, fitRect, inflate, lerpRect, mul, perspective, scaleOf, translate } from "./geometry.ts";
import type { Rect } from "./list.ts";
import { lookOf, mixColor, type Look, type Painter, type PaintHooks } from "./paint.ts";
import { screenGlyphs } from "../evaluate/scene-frame.ts";
import type { SceneFrame, Target } from "../evaluate/scene-frame.ts";
import type { LBox } from "../layout/layout.ts";
import { samePicture } from "../evaluate/tree.ts";

// A Morph transition between two scenes. Elements whose morph key exists in both scenes travel
// from where they were to where they are going: their box, corners, colors and shadow blend,
// images re-crop as they move, identical text moves glyph by glyph, and everything inside them
// cross-fades within the moving box. Everything else leaves and arrives with the presets.

export interface TransitionState {
  /** Frames since the transition began. */
  readonly elapsed: number;
  readonly frames: number;
  /** Eased progress, 0 → 1. */
  readonly progress: number;
  readonly fps: number;
  readonly others: { readonly enter: EnterPreset; readonly exit: ExitPreset; readonly stagger: number };
}

export function paintTransition(p: Painter, a: SceneFrame, b: SceneFrame, t: TransitionState): void {
  const pairs = new Set([...b.targets.keys()].filter((k) => a.targets.has(k)));
  const hooksA: PaintHooks = { keyed: (key) => pairs.has(key) };
  const enter = enterSpec(t.others.enter);
  const arrive = (i: number) => enterPose(enter, t.elapsed - i * t.others.stagger, t.fps);
  // Pairs inside another pair (a photo inside the window) are flights: they travel above
  // everything, then dissolve into their real place, where the new scene draws them normally
  // (under the overlays and text that belong on top of them).
  const parents = new Map<LBox, LBox>();
  const index = (lb: LBox) => lb.children.forEach((c) => { parents.set(c, lb); index(c); });
  index(b.layout);
  const pairBoxes = new Set([...pairs].flatMap((k) => {
    const tb = b.targets.get(k);
    return tb && tb.kind === "box" ? [tb.lbox] : [];
  }));
  const nested = new Set([...pairs].filter((k) => {
    const tb = b.targets.get(k);
    if (!tb) return false;
    for (let up = tb.kind === "box" ? parents.get(tb.lbox) : tb.lbox; up; up = parents.get(up)) if (pairBoxes.has(up)) return true;
    return false;
  }));
  const hooksB: PaintHooks = {
    keyed: (key, lb, owner) => {
      if (!pairs.has(key) || nested.has(key)) return false;
      const ta = a.targets.get(key), tb = b.targets.get(key);
      if (ta && tb && tb.lbox === lb && tb.owner === owner) drawPair(p, a, b, ta, tb, t, hooksA, hooksB2);
      return true;
    },
    stagePose: arrive,
    stageAlpha: arrive(0).opacity,
  };
  const hooksB2: PaintHooks = { keyed: (key, lb, owner) => hooksB.keyed?.(key, lb, owner) ?? false };

  // The scene that leaves, as one picture with the exit preset (e.g. receding into depth).
  const leave = exitPose(exitSpec(t.others.exit), t.elapsed);
  const surface = p.surfaceRect();
  const k = scaleOf(p.device);
  const cx = surface.w / 2, cy = surface.h / 2;
  const outer = mul(about(cx, cy, leave.scale, leave.rotate), translate(leave.x * k, leave.y * k));
  const layered = !isRest({ ...leave, x: 0, y: 0, scale: 1, rotate: 0 });
  if (leave.opacity > 0.002) {
    if (layered) p.layer(surface, { opacity: leave.opacity, brightness: leave.brightness, saturate: 1, blur: leave.blur * k });
    p.scene(a, hooksA, outer);
    if (layered) p.popLayer(leave.turn !== 0 || leave.tilt !== 0 ? perspective(bounds(outer, surface), leave.turn, leave.tilt, 1800 * k) : undefined);
  }
  p.scene(b, hooksB);
  const landing = 1 - smooth((t.progress - 0.72) / 0.28);
  for (const key of nested) {
    const ta = a.targets.get(key), tb = b.targets.get(key);
    if (ta && tb && landing > 0.002) drawFlight(p, a, b, ta, tb, t.progress, landing);
  }
}

/** A nested pair in flight: the photo or the text itself, without its surroundings. */
function drawFlight(p: Painter, a: SceneFrame, b: SceneFrame, ta: Target, tb: Target, e: number, alpha: number): void {
  const cur = lerpRect(ta.screen, tb.screen, e);
  const ga = screenGlyphs(a, ta), gb = screenGlyphs(b, tb);
  if (ga.length > 0 && ga.length === gb.length && ga.every((x, i) => x.glyph === gb[i]?.glyph)) {
    p.morphGlyphs(ga, gb, e, alpha);
    return;
  }
  const ca = ta.lbox.box.content, cb = tb.lbox.box.content;
  if (ta.kind === "box" && tb.kind === "box" && ca.kind === "image" && cb.kind === "image") {
    const radius = lerp(lookOf(ta.lbox, 0, 0).radii.tl * scaleOf(a.camera), lookOf(tb.lbox, 0, 0).radii.tl * scaleOf(b.camera), e);
    const fit = tb.lbox.box.style.objectFit === "fill" ? ta.lbox.box.style.objectFit : tb.lbox.box.style.objectFit;
    p.imageRect(cb.picture, cur, p.screen, fit, tb.lbox.box.style.objectPosition, radius, alpha);
    return;
  }
  drawMapped(p, b, tb, cur, alpha, {}, inflate(bounds(p.screen, cur), 4));
}

const scaleLook = (look: Look, z: number): Look => ({
  background: look.background,
  radii: { tl: look.radii.tl * z, tr: look.radii.tr * z, br: look.radii.br * z, bl: look.radii.bl * z },
  shadows: look.shadows.map((s) => ({ ...s, x: s.x * z, y: s.y * z, blur: s.blur * z, spread: s.spread * z })),
  border: [scaleSide(look.border[0], z), scaleSide(look.border[1], z), scaleSide(look.border[2], z), scaleSide(look.border[3], z)],
});
const scaleSide = (s: Side, z: number): Side => ({ width: s.width * z, color: s.color });
const mixSide = (a: Side, b: Side, t: number): Side => ({ width: lerp(a.width, b.width, t), color: mixColor(a.color, b.color, t) });

/** Corners, borders and shadows blend; a solid background blends, anything else cross-fades. */
function mixLook(a: Look, b: Look, t: number, tone: number): { readonly look: Look; readonly under: Look | null; readonly overAlpha: number } {
  // Outer shadows pair with outer ones and inset with inset: one can't become the other.
  const mixed = (inset: boolean) => {
    const from = a.shadows.filter((s) => s.inset === inset), to = b.shadows.filter((s) => s.inset === inset);
    const clear = { x: 0, y: 0, blur: 0, spread: 0, color: { r: 0, g: 0, b: 0, a: 0 }, inset };
    return Array.from({ length: Math.max(from.length, to.length) }, (_, i) => {
      const sa = from[i] ?? { ...(to[i] ?? clear), color: { ...(to[i] ?? clear).color, a: 0 } };
      const sb = to[i] ?? { ...sa, color: { ...sa.color, a: 0 } };
      return { x: lerp(sa.x, sb.x, t), y: lerp(sa.y, sb.y, t), blur: lerp(sa.blur, sb.blur, t), spread: lerp(sa.spread, sb.spread, t), color: mixColor(sa.color, sb.color, t), inset };
    });
  };
  const shadows = [...mixed(false), ...mixed(true)];
  const radii = { tl: lerp(a.radii.tl, b.radii.tl, t), tr: lerp(a.radii.tr, b.radii.tr, t), br: lerp(a.radii.br, b.radii.br, t), bl: lerp(a.radii.bl, b.radii.bl, t) };
  const border: Look["border"] = [mixSide(a.border[0], b.border[0], t), mixSide(a.border[1], b.border[1], t), mixSide(a.border[2], b.border[2], t), mixSide(a.border[3], b.border[3], t)];
  const fa = a.background.length === 1 ? a.background[0] : undefined;
  const fb = b.background.length === 1 ? b.background[0] : undefined;
  if (fa?.kind === "color" && fb?.kind === "color") return { look: { background: [{ kind: "color", color: mixColor(fa.color, fb.color, tone) }], radii, shadows, border }, under: null, overAlpha: 1 };
  if (a.background.length === 0 && fb?.kind === "color") return { look: { background: [{ kind: "color", color: { ...fb.color, a: fb.color.a * tone } }], radii, shadows, border }, under: null, overAlpha: 1 };
  if (fa?.kind === "color" && b.background.length === 0) return { look: { background: [{ kind: "color", color: { ...fa.color, a: fa.color.a * (1 - tone) } }], radii, shadows, border }, under: null, overAlpha: 1 };
  // Gradients: the old one stays underneath while the new one fades in over it.
  return { look: { background: b.background, radii, shadows, border }, under: { background: a.background, radii, shadows: [], border }, overAlpha: tone };
}

function drawPair(p: Painter, a: SceneFrame, b: SceneFrame, ta: Target, tb: Target, t: TransitionState, hooksA: PaintHooks, hooksB: PaintHooks): void {
  const e = t.progress;
  // Big containers dip back slightly mid-morph, which reads as depth rather than a flat swap.
  const straight = lerpRect(ta.screen, tb.screen, e);
  const ratio = (tb.screen.w * tb.screen.h) / Math.max(1, ta.screen.w * ta.screen.h);
  const similar = ratio > 0.6 && ratio < 1.7;
  const dip = similar ? 1 - 0.045 * sin(PI * e) * Math.min(1, (straight.w * straight.h) / (800 * 500)) : 1;
  const cur = { x: straight.x + (straight.w * (1 - dip)) / 2, y: straight.y + (straight.h * (1 - dip)) / 2, w: straight.w * dip, h: straight.h * dip };
  const screen = p.screen;
  const camA = p.cameraOf(a), camB = p.cameraOf(b);
  // The old contents clear in the first third; the new ones arrive after, so they never overlap.
  // A short overlap keeps the box from ever looking empty.
  const handoff = t.frames * 0.3;
  const fadeOut = 1 - smooth(t.elapsed / (handoff * 1.2));
  const arrival = handoff * 0.55;
  const fadeIn = smooth((t.elapsed - arrival) / (t.frames - arrival));
  const area = inflate(bounds(screen, cur), 4);

  // Identical text: every glyph flies from its old place and size to its new one.
  const ga = screenGlyphs(a, ta), gb = screenGlyphs(b, tb);
  const sameText = ga.length > 0 && ga.length === gb.length && ga.every((x, i) => x.glyph === gb[i]?.glyph);
  const bare = (target: Target) => target.kind === "owner" || (target.lbox.box.content.kind === "text" && target.lbox.box.style.background.length === 0);
  if (sameText && bare(ta) && bare(tb)) {
    p.morphGlyphs(ga, gb, e);
    return;
  }

  if (ta.kind === "box" && tb.kind === "box") {
    const la = ta.lbox, lb = tb.lbox;
    const tone = smooth((t.elapsed / t.frames - 0.18) / 0.4);
    const look = mixLook(scaleLook(lookOf(la, 0, 0), scaleOf(a.camera)), scaleLook(lookOf(lb, 0, 0), lb.box.screen ? 1 : scaleOf(b.camera)), e, tone);
    if (look.under) p.decorateRect(cur, screen, { ...look.under, shadows: look.look.shadows });
    p.decorateRect(cur, screen, look.under ? { ...look.look, shadows: [] } : look.look, look.overAlpha);
    const ca = la.box.content, cb = lb.box.content;
    const radius = look.look.radii.tl;
    if (ca.kind === "image" && cb.kind === "image") {
      // A photo moving into its new frame: re-crop continuously instead of stretching.
      const fit = lb.box.style.objectFit === "fill" ? la.box.style.objectFit : lb.box.style.objectFit;
      if (samePicture(ca.picture, cb.picture)) p.imageRect(cb.picture, cur, screen, fit, lb.box.style.objectPosition, radius, 1);
      else {
        p.imageRect(ca.picture, cur, screen, fit, la.box.style.objectPosition, radius, 1);
        p.imageRect(cb.picture, cur, screen, fit, lb.box.style.objectPosition, radius, e);
      }
      return;
    }
    const clip = la.box.style.overflowHidden || lb.box.style.overflowHidden;
    if (clip) {
      p.list.transform(screen);
      p.list.pushClip(cur, radius);
    }
    const mA = mul(screen, mul(fitRect(ta.screen, cur), a.camera));
    if (fadeOut > 0.002) {
      p.layer(area, { opacity: fadeOut, brightness: 1, saturate: 1, blur: 0 });
      p.ownContent(a, la, mA, camA, hooksA);
      p.children(a, la, mA, camA, hooksA);
      p.popLayer();
    }
    const mB = mul(screen, mul(fitRect(tb.screen, cur), lb.box.screen ? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } : b.camera));
    if (fadeIn > 0.002 && lb.box.content.kind !== "boxes") {
      p.layer(area, { opacity: fadeIn, brightness: 1, saturate: 1, blur: 0 });
      p.ownContent(b, lb, mB, camB, hooksB);
      p.popLayer();
    }
    // The new contents arrive with the enter preset, one after another.
    const enter = enterSpec(t.others.enter);
    p.children(b, lb, mB, camB, hooksB, (i) => enterPose(enter, t.elapsed - arrival - i * Math.max(2, t.others.stagger), t.fps));
    if (clip) p.list.popClip();
    return;
  }

  // Anything else (text to a box, a box to text): cross-fade the two inside the moving box.
  drawMapped(p, a, ta, cur, fadeOut, hooksA, area);
  drawMapped(p, b, tb, cur, fadeIn, hooksB, area);
}

function drawMapped(p: Painter, sf: SceneFrame, target: Target, cur: Rect, alpha: number, hooks: PaintHooks, area: Rect): void {
  if (alpha <= 0.002) return;
  const screen = p.screen;
  const m = mul(screen, mul(fitRect(target.screen, cur), target.lbox.box.screen ? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } : sf.camera));
  p.layer(area, { opacity: alpha, brightness: 1, saturate: 1, blur: 0 });
  if (target.kind === "box") {
    p.decorate(target.lbox, m, lookOf(target.lbox, 0, 0));
    p.ownContent(sf, target.lbox, m, p.cameraOf(sf), hooks);
    p.children(sf, target.lbox, m, p.cameraOf(sf), hooks);
  } else {
    const text = target.lbox.text;
    const c = target.lbox.box.content;
    if (text && c.kind === "text") p.glyphs(text.paragraph.glyphs.filter((g) => g.visible && c.runs[g.run]?.owner === target.owner), text.x, text.y, m, (g) => g.color, 1);
  }
  p.popLayer();
}
