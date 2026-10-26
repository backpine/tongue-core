import { clamp, cosh, easeOf, exp, frameOf, log, sinh, tanh, type Child, type Color, type ShotNode } from "@tongue-core/film/model";
import { layout, type LBox } from "../layout/layout.ts";
import { bounds, contains } from "../paint/geometry.ts";
import type { Affine, Rect } from "../paint/list.ts";
import type { FontLibrary } from "../text/fonts.ts";
import { evaluate, type Controls, type SoundEvent } from "./evaluate.ts";
import type { Box, Picture } from "./tree.ts";

// One scene at one frame of its own time, laid out and framed: what the painter and the morph
// need. The camera, the pointer, hover and press, and keyed elements travelling within the scene
// are all worked out here.

export interface Target {
  readonly key: string;
  readonly kind: "box" | "owner";
  /** The box itself, or the paragraph box that holds the owner's text. */
  readonly lbox: LBox;
  readonly owner: number;
  readonly stage: Rect;
  /** Where it is on screen (design pixels). */
  readonly screen: Rect;
}

export interface PointerState {
  readonly x: number;
  readonly y: number;
  readonly press: number;
}

/** One glyph as it appears on screen (design pixels), for glyph-by-glyph morphs. */
export interface ScreenGlyph {
  readonly glyph: number;
  readonly font: number;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly color: Color;
}

export interface Travel {
  readonly from: Rect;
  readonly t: number;
  /** The text's glyphs where it was, when the travelling element is text. */
  readonly glyphs: ReadonlyArray<ScreenGlyph>;
}

/** The visible glyphs of a target (a text box, or one owner's text), in screen space. */
export function screenGlyphs(sf: SceneFrame, target: Target): ReadonlyArray<ScreenGlyph> {
  const lb = target.lbox;
  const c = lb.box.content;
  if (c.kind !== "text" || !lb.text) return [];
  const text = lb.text;
  const cam = lb.box.screen ? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } : sf.camera;
  const z = Math.sqrt(Math.abs(cam.a * cam.d - cam.b * cam.c));
  return text.paragraph.glyphs
    .filter((g) => g.visible && g.word >= 0 && (target.kind === "box" || c.runs[g.run]?.owner === target.owner))
    .map((g) => ({ glyph: g.glyph, font: g.font, x: cam.a * (text.x + g.x) + cam.c * (text.y + g.y) + cam.e, y: cam.b * (text.x + g.x) + cam.d * (text.y + g.y) + cam.f, size: g.size * z, color: g.color }));
}

export interface SceneFrame {
  readonly frame: number;
  readonly layout: LBox;
  /** Stage → screen (design pixels). */
  readonly camera: Affine;
  readonly pointer: PointerState | null;
  readonly hover: ReadonlyMap<Box, number>;
  readonly press: ReadonlyMap<Box, number>;
  readonly targets: ReadonlyMap<string, Target>;
  readonly travel: ReadonlyMap<string, Travel>;
  readonly sounds: ReadonlyArray<SoundEvent>;
}

export interface SceneEnv {
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly fonts: FontLibrary;
  /** The frame of each video playing in the scene, by asset name (see media/video.ts). */
  readonly videoFrame: (asset: string, seconds: number) => number;
  readonly imageSize: (picture: Picture) => { readonly width: number; readonly height: number };
  readonly soundWindow: number;
}

/** A scene's markup at `frame` of its own time (0 is its first frame). */
export function buildScene(content: ReadonlyArray<Child>, frame: number, env: SceneEnv, withTravel = true): SceneFrame {
  const ev = evaluate(content, frame, { fps: env.fps, width: env.width, height: env.height, soundWindow: env.soundWindow, videoFrame: env.videoFrame });
  const root = layout(ev.root, env.width, env.height, env);
  const all: Array<LBox> = [];
  const byId = new Map<string, LBox>();
  const visit = (lb: LBox) => {
    all.push(lb);
    if (lb.box.id && !byId.has(lb.box.id)) byId.set(lb.box.id, lb);
    lb.children.forEach(visit);
  };
  visit(root);
  // Ids on inline text (a Typing or a span) frame just that text.
  const ownerRects = new Map<string, Rect>();
  for (const lb of all) {
    const content = lb.box.content;
    if (content.kind !== "text" || !lb.text) continue;
    const text = lb.text;
    content.owners.forEach((o, i) => {
      const r = text.paragraph.owners.get(i);
      if (o.id && r && !ownerRects.has(o.id)) ownerRects.set(o.id, { x: text.x + r.x, y: text.y + r.y, w: r.w, h: r.h });
    });
  }
  const rectOf = (id: string): Rect | null => {
    const lb = byId.get(id);
    return lb ? { x: lb.x, y: lb.y, w: lb.w, h: lb.h } : ownerRects.get(id) ?? null;
  };

  const camera = cameraAt(ev.controls, frame, rectOf, env);
  // A pointer move whose target has since disappeared (a button replaced after its click) lands
  // where the target was when the move ended.
  const later = new Map<number, (id: string) => Rect | null>();
  const target = (id: string, end: number): Rect | null => {
    const now = rectOf(id);
    if (now) return now;
    let lookup = later.get(end);
    if (!lookup) {
      const past = layout(evaluate(content, end, { fps: env.fps, width: env.width, height: env.height, soundWindow: 0, videoFrame: env.videoFrame }).root, env.width, env.height, env);
      lookup = (want: string) => {
        const find = (lb: LBox): LBox | null => (lb.box.id === want ? lb : lb.children.reduce<LBox | null>((hit, c) => hit ?? find(c), null));
        const hit = find(past);
        return hit ? { x: hit.x, y: hit.y, w: hit.w, h: hit.h } : null;
      };
      later.set(end, lookup);
    }
    return lookup(id);
  };
  const pointer = pointerAt(ev.controls, frame, target);
  const { hover, press } = interaction(ev.controls, frame, all, target, env.fps);

  const targets = new Map<string, Target>();
  for (const lb of all) {
    const key = lb.box.morph;
    if (key && !targets.has(key)) {
      const stage = { x: lb.x, y: lb.y, w: lb.w, h: lb.h };
      targets.set(key, { key, kind: "box", lbox: lb, owner: -1, stage, screen: lb.box.screen ? stage : bounds(camera, stage) });
    }
    const content = lb.box.content;
    if (content.kind !== "text" || !lb.text) continue;
    const text = lb.text;
    content.owners.forEach((o, i) => {
      const r = text.paragraph.owners.get(i);
      if (!o.morph || !r || targets.has(o.morph)) return;
      const stage = { x: text.x + r.x, y: text.y + r.y, w: r.w, h: r.h };
      targets.set(o.morph, { key: o.morph, kind: "owner", lbox: lb, owner: i, stage, screen: bounds(camera, stage) });
    });
  }

  const travel = new Map<string, Travel>();
  if (withTravel) {
    for (const sw of ev.controls.switches) {
      const before = buildScene(content, sw.at - 1, env, false);
      const t = easeOf("glide")((frame - sw.at) / sw.frames);
      for (const key of sw.keys) {
        const was = before.targets.get(key);
        const is = targets.get(key);
        if (was && is) travel.set(key, { from: was.screen, t, glyphs: screenGlyphs(before, was) });
      }
    }
  }
  return { frame, layout: root, camera, pointer, hover, press, targets, travel, sounds: ev.controls.sounds };
}

// --- Camera ---------------------------------------------------------------------------------

interface View {
  readonly cx: number;
  readonly cy: number;
  /** Width of the stage region in view (smaller is more zoomed in). */
  readonly w: number;
}

function resolveShot(shot: ShotNode, rectOf: (id: string) => Rect | null, env: SceneEnv): View {
  const W = env.width, H = env.height;
  const [ox, oy] = shot.offset;
  if (shot.fit.length > 0) {
    let r: Rect | null = null;
    for (const id of shot.fit) {
      const one = rectOf(id);
      if (!one) continue;
      r = r ? { x: Math.min(r.x, one.x), y: Math.min(r.y, one.y), w: Math.max(r.x + r.w, one.x + one.w) - Math.min(r.x, one.x), h: Math.max(r.y + r.h, one.y + one.h) - Math.min(r.y, one.y) } : one;
    }
    if (r) {
      const zoom = Math.min(W / (r.w + 2 * shot.pad), H / (r.h + 2 * shot.pad));
      return { cx: r.x + r.w / 2 + ox, cy: r.y + r.h / 2 + oy, w: W / zoom };
    }
  }
  if (shot.focus) {
    const r = rectOf(shot.focus);
    if (r) return { cx: r.x + r.w / 2 + ox, cy: r.y + r.h / 2 + oy, w: W / (shot.zoom ?? 1) };
  }
  return { cx: W / 2 + ox, cy: H / 2 + oy, w: W / (shot.zoom ?? 1) };
}

/** Smooth zoom and pan (van Wijk & Nuij): long moves pull back a little on the way. */
function zoomPath(a: View, b: View, t: number): View {
  const rho = 1.1, rho2 = rho * rho, rho4 = rho2 * rho2;
  const dx = b.cx - a.cx, dy = b.cy - a.cy, d2 = dx * dx + dy * dy;
  if (d2 < 1e-6) {
    const s = log(b.w / a.w);
    return { cx: a.cx + t * dx, cy: a.cy + t * dy, w: a.w * exp(t * s) };
  }
  const d1 = Math.sqrt(d2);
  const b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1);
  const b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
  const r0 = log(Math.sqrt(b0 * b0 + 1) - b0);
  const r1 = log(Math.sqrt(b1 * b1 + 1) - b1);
  const S = (r1 - r0) / rho;
  const s = t * S;
  const coshr0 = cosh(r0);
  const u = (a.w / (rho2 * d1)) * (coshr0 * tanh(rho * s + r0) - sinh(r0));
  return { cx: a.cx + u * dx, cy: a.cy + u * dy, w: (a.w * coshr0) / cosh(rho * s + r0) };
}

function cameraAt(controls: Controls, frame: number, rectOf: (id: string) => Rect | null, env: SceneEnv): Affine {
  const cam = controls.camera;
  const W = env.width, H = env.height;
  let view: View = { cx: W / 2, cy: H / 2, w: W };
  if (cam && cam.shots.length > 0) {
    const shots = [...cam.shots].sort((x, y) => frameOf(x.at) - frameOf(y.at));
    const drifted = (k: number, f: number): View => {
      const shot = shots[k];
      if (!shot) return view;
      const v = resolveShot(shot, rectOf, env);
      const held = Math.max(0, f - frameOf(shot.at)) / env.fps;
      return cam.node.drift === 0 ? v : { ...v, w: v.w / (1 + cam.node.drift * held) };
    };
    const stateAt = (k: number, f: number): View => {
      const shot = shots[k];
      if (!shot || k === 0) return drifted(0, f);
      const at = frameOf(shot.at);
      const from = stateAt(k - 1, at);
      const frames = shot.frames ?? cam.node.frames;
      const t = easeOf(shot.ease ?? cam.node.ease)(clamp((f - at) / frames, 0, 1));
      return t >= 1 ? drifted(k, f) : zoomPath(from, drifted(k, f), t);
    };
    let k = -1;
    shots.forEach((s, i) => { if (frameOf(s.at) <= frame) k = i; });
    view = stateAt(Math.max(0, k), frame);
  }
  const zoom = W / view.w;
  return { a: zoom, b: 0, c: 0, d: zoom, e: W / 2 - view.cx * zoom, f: H / 2 - view.cy * zoom };
}

// --- Pointer --------------------------------------------------------------------------------

type Resolve = (id: string, end: number) => Rect | null;

function pointerPosition(controls: Controls, frame: number, rectOf: Resolve): { readonly x: number; readonly y: number } | null {
  const p = controls.pointer;
  if (!p) return null;
  let pos = { x: p.node.from[0], y: p.node.from[1] };
  const moves = [...p.moves].sort((x, y) => frameOf(x.at) - frameOf(y.at));
  for (const m of moves) {
    const at = frameOf(m.at);
    if (frame < at) break;
    const r = rectOf(m.to, at + m.frames);
    if (!r) continue;
    const target = { x: r.x + r.w * m.anchor[0], y: r.y + r.h * m.anchor[1] };
    const t = easeOf("swift")(clamp((frame - at) / m.frames, 0, 1));
    if (t >= 1) { pos = target; continue; }
    // A quadratic Bézier bowed to one side, like a hand moving a mouse.
    const mx = (pos.x + target.x) / 2, my = (pos.y + target.y) / 2;
    const dx = target.x - pos.x, dy = target.y - pos.y;
    const cx = mx - dy * m.arc, cy = my + dx * m.arc;
    const u = 1 - t;
    return { x: u * u * pos.x + 2 * u * t * cx + t * t * target.x, y: u * u * pos.y + 2 * u * t * cy + t * t * target.y };
  }
  return pos;
}

/** 0 → 1 → 0 around a click: down over 3 frames, back up over 8. */
const clickEnvelope = (frame: number, at: number) => (frame < at - 3 || frame > at + 8 ? 0 : frame <= at ? (frame - (at - 3)) / 3 : 1 - (frame - at) / 8);

function pointerAt(controls: Controls, frame: number, rectOf: Resolve): PointerState | null {
  const pos = pointerPosition(controls, frame, rectOf);
  if (!pos || !controls.pointer) return null;
  const press = controls.pointer.clicks.reduce((m, c) => Math.max(m, clickEnvelope(frame, frameOf(c.at))), 0);
  return { x: pos.x, y: pos.y, press };
}

function interaction(controls: Controls, frame: number, all: ReadonlyArray<LBox>, rectOf: Resolve, fps: number) {
  const hover = new Map<Box, number>();
  const press = new Map<Box, number>();
  if (!controls.pointer) return { hover, press };
  const deepest = (x: number, y: number, want: (b: Box) => boolean): Box | null => {
    let found: Box | null = null;
    for (const lb of all) if (want(lb.box) && contains({ x: lb.x, y: lb.y, w: lb.w, h: lb.h }, x, y)) found = lb.box;
    return found;
  };
  // Hover fades over a few frames: average whether the pointer was inside recently.
  const samples = Math.max(1, Math.round(fps / 6));
  for (let k = 0; k < samples; k++) {
    const pos = pointerPosition(controls, frame - k, rectOf);
    if (!pos) continue;
    const box = deepest(pos.x, pos.y, (b) => b.hovered !== null);
    if (box) hover.set(box, (hover.get(box) ?? 0) + 1 / samples);
  }
  for (const c of controls.pointer.clicks) {
    const at = frameOf(c.at);
    const amount = clickEnvelope(frame, at);
    if (amount <= 0) continue;
    const pos = pointerPosition(controls, at, rectOf);
    const box = pos ? deepest(pos.x, pos.y, (b) => b.pressed !== null) : null;
    if (box) press.set(box, Math.max(press.get(box) ?? 0, amount));
  }
  return { hover, press };
}

