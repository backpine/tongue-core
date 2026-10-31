import {
  composePose, easeOf, enterPose, enterSpec, exitLength, exitPose, exitSpec, flatten, frameOf, isAt, isImageAsset, isVideoAsset, keysOf, node, rest, timeAt, withTime,
  type CameraNode, type Child, type ClickNode, type Cues, type FullPose, type MaskNode, type MotionBlurNode, type MoveNode, type Node, type PointerNode, type PropRecord, type SayNode, type ShotNode,
  type ShowNode, type TypingNode,
} from "@tongue-core/film/model";
import { schedule, typedAt } from "./typing.ts";
import { parseColor, StyleError } from "../style/parse.ts";
import { computeStyle, defaults, overrideOf, recordOf, rootText, textStyleOf } from "../style/resolve.ts";
import { parsePath, parseViewBox } from "../style/svg.ts";
import type { Computed, TextStyle } from "../style/computed.ts";
import type { StrokeCap, StrokeJoin } from "../paint/stroke.ts";
import type { Box, Caret, Owner, Picture, Quad, Run, SayState, SvgPath } from "./tree.ts";

// Runs a scene's markup at one frame of its own time and resolves the primitives (Show, Typing,
// Say, Fill…) into a plain box tree, plus the scene's camera, pointer and the sounds due on this
// frame.

export interface SoundEvent {
  readonly kind: "key" | "click";
  /** Exact (fractional) frame the sound starts. */
  readonly at: number;
}

export interface MorphSwitch {
  /** The frame a Show began. Keyed elements inside it travel from where they were just before. */
  readonly at: number;
  readonly frames: number;
  readonly keys: ReadonlySet<string>;
}

export interface Controls {
  readonly camera: { readonly node: CameraNode; readonly shots: ReadonlyArray<ShotNode> } | null;
  readonly pointer: { readonly node: PointerNode; readonly moves: ReadonlyArray<MoveNode>; readonly clicks: ReadonlyArray<ClickNode> } | null;
  readonly sounds: ReadonlyArray<SoundEvent>;
  readonly switches: ReadonlyArray<MorphSwitch>;
}

export interface Evaluated {
  readonly root: Box;
  readonly controls: Controls;
}

export interface EvalEnv {
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  /** Collect sounds that start within [frame, frame + soundWindow). */
  readonly soundWindow: number;
  /** Which frame of a video file plays at `seconds` into it (clamped to the frames it has). */
  readonly videoFrame: (asset: string, seconds: number) => number;
}

type Item =
  | { readonly kind: "box"; readonly box: Box }
  | { readonly kind: "inline"; readonly runs: ReadonlyArray<Run>; readonly owners: ReadonlyArray<Owner>; readonly caret: Caret | null };

interface Ctx {
  readonly text: TextStyle;
  /** Pose for the next box created at this level (from an enclosing Show). */
  readonly pose: FullPose;
  /** Height fraction for the next box created at this level (Show `expand`). */
  readonly grow: number;
}

class EvalError extends Error {
  override readonly name = "EvalError";
}

/** Child nodes with function components run (Shot, Pointer.Move and the like are components). */
function nodesOf(children: ReadonlyArray<Child>): ReadonlyArray<Node> {
  return flatten(children).flatMap((c): ReadonlyArray<Node> => {
    if (typeof c === "string") return [];
    if (c.kind === "component") return nodesOf([c.render()]);
    return [c];
  });
}

const isWhitespace = (item: Item) => item.kind === "inline" && item.runs.every((r) => r.text.trim().length === 0);

export function evaluate(content: ReadonlyArray<Child>, frame: number, env: EvalEnv): Evaluated {
  const ev = new Evaluator(frame, env);
  const root = withTime(timeAt(frame, env.fps), () => ev.root(content));
  return { root, controls: ev.controls() };
}

class Evaluator {
  private camera: Controls["camera"] = null;
  private pointer: Controls["pointer"] = null;
  private readonly sounds: Array<SoundEvent> = [];
  private readonly switches: Array<MorphSwitch> = [];
  /** Morph keys seen while walking, one set per open Show. */
  private readonly keyStack: Array<Set<string>> = [];
  /** Where each narration's word matching has got to (Says match words in order). */
  private readonly sayCursors = new Map<Cues, number>();

  /** Set for one of MotionBlur's samples: it is a moment between frames, not the frame. */
  private readonly sampling: boolean;

  /** `parent`: the evaluator a MotionBlur sample passes its sounds to; `null` drops them. */
  constructor(private readonly frame: number, private readonly env: EvalEnv, private readonly parent: Evaluator | null | undefined = undefined) {
    this.sampling = parent !== undefined;
  }

  controls(): Controls {
    return { camera: this.camera, pointer: this.pointer, sounds: this.sounds, switches: this.switches };
  }

  private sound(kind: SoundEvent["kind"], at: number) {
    if (this.sampling) { this.parent?.sound(kind, at); return; }
    if (at >= this.frame && at < this.frame + this.env.soundWindow) this.sounds.push({ kind, at });
  }

  private noteKey(key: string | null) {
    if (key) for (const set of this.keyStack) set.add(key);
  }

  root(content: ReadonlyArray<Child>): Box {
    const items = this.children(content, { text: rootTextFallback, pose: rest, grow: 1 });
    const boxes = this.asBoxes(items, rootTextFallback);
    // A scene is normally one <Stage>; anything else is wrapped in a full-frame box.
    const only = boxes[0];
    if (boxes.length === 1 && only && only.tag === "stage") return only;
    return this.stageBox(null, boxes, rootTextFallback);
  }

  private stageBox(style: Readonly<Record<string, unknown>> | null, children: ReadonlyArray<Box>, text: TextStyle): Box {
    const base = computeStyle(style, text, "div");
    return {
      tag: "stage", id: null, morph: null, hovered: null, pressed: null, pose: rest, screen: false, grow: 1,
      style: { ...base, position: "relative", width: { kind: "px", v: this.env.width }, height: { kind: "px", v: this.env.height }, overflowHidden: false },
      content: { kind: "boxes", children },
    };
  }

  private children(children: ReadonlyArray<Child>, ctx: Ctx): ReadonlyArray<Item> {
    return flatten(children).flatMap((c) => this.walk(c, ctx));
  }

  private walk(c: Node | string, ctx: Ctx): ReadonlyArray<Item> {
    if (typeof c === "string") return [{ kind: "inline", runs: [{ text: c, style: ctx.text, owner: -1, visible: null }], owners: [], caret: null }];
    switch (c.kind) {
      case "component": return this.children([c.render()], ctx);
      case "fragment": return this.children(c.children, ctx);
      case "element": return this.element(c.tag, c.props, c.children, ctx);
      case "show": return this.show(c, ctx);
      case "camera": {
        if (this.sampling) throw new EvalError("<Camera> can't go inside <MotionBlur>: put the MotionBlur inside the camera's world.");
        this.camera = { node: c, shots: nodesOf(c.children).flatMap((s) => (s.kind === "shot" ? [s] : [])) };
        return [];
      }
      case "pointer": return this.pointerNode(c);
      case "typing": return this.typing(c, ctx);
      case "say": return this.sayGroup([c], ctx);
      case "fill": return this.fill(c, ctx);
      case "stage": {
        const text = textStyleOf(c.style, ctx.text, "div");
        const kids = this.asBoxes(this.children(c.children, { text, pose: rest, grow: 1 }), text);
        return [{ kind: "box", box: { ...this.stageBox(c.style, kids, ctx.text), pose: ctx.pose } }];
      }
      case "center": return this.center(c.style, c.children, ctx);
      case "mask": return this.mask(c, ctx);
      case "motion-blur": return this.motionBlur(c, ctx);
      case "shot": case "move": case "click": return [];
      case "clip": case "transition": case "track": case "film":
        throw new EvalError(`<${c.kind === "film" ? "Film" : c.kind === "track" ? "Track" : c.kind === "clip" ? "Clip" : "Transition"}> belongs in the timeline, not inside a scene.`);
    }
  }

  private element(tag: string, props: Readonly<Record<string, unknown>>, children: ReadonlyArray<Child>, ctx: Ctx): ReadonlyArray<Item> {
    const styleRecord = recordOf(props["style"], `<${tag}> style`);
    const id = typeof props["id"] === "string" ? props["id"] : null;
    // Every sample would hold the same key, and a key means one element. Inside a blur there is none.
    const morph = !this.sampling && typeof props["morph"] === "string" ? props["morph"] : null;
    this.noteKey(morph);
    const style = computeStyle(styleRecord, ctx.text, tag);
    if (style.display === "none") return [];
    const inner: Ctx = { text: style.text, pose: rest, grow: 1 };
    if (style.display === "inline") {
      // An inline element contributes styled runs; its id/morph tag them as an owner.
      const items = this.children(children, inner);
      const owners: Array<Owner> = [];
      const runs: Array<Run> = [];
      let caret: Caret | null = null;
      const self = id !== null || morph !== null ? owners.push({ id, morph }) - 1 : -1;
      for (const item of items) {
        if (item.kind === "box") throw new EvalError(`<${tag}> is inline and cannot contain block elements.`);
        const base = owners.length;
        owners.push(...item.owners);
        runs.push(...item.runs.map((r) => ({ ...r, owner: r.owner >= 0 ? r.owner + base : self })));
        caret = item.caret ?? caret;
      }
      return [{ kind: "inline", runs, owners, caret }];
    }
    const hovered = overrideOf(props["hovered"], `<${tag}> hovered`);
    const pressed = overrideOf(props["pressed"], `<${tag}> pressed`);
    const shell = { tag, id, morph, style, hovered, pressed, pose: ctx.pose, screen: false, grow: ctx.grow, corners: cornersOf(props["corners"], style, tag) };
    if (tag === "img") {
      const src = props["src"];
      if (!isImageAsset(src)) throw new EvalError("<img> needs src={an image asset}.");
      return [{ kind: "box", box: { ...shell, content: { kind: "image", picture: { kind: "image", asset: src } } } }];
    }
    if (tag === "video") return [{ kind: "box", box: { ...shell, content: { kind: "image", picture: this.videoPicture(props) } } }];
    if (tag === "svg") {
      const view = props["viewBox"];
      if (typeof view !== "string") throw new EvalError("<svg> needs a viewBox.");
      const paths = flatten(children).flatMap((k): ReadonlyArray<SvgPath> => {
        if (typeof k === "string" || k.kind !== "element" || k.tag !== "path") return [];
        return [pathOf(k.props, style.text)];
      });
      return [{ kind: "box", box: { ...shell, content: { kind: "svg", view: parseViewBox(view), paths } } }];
    }
    const items = this.children(children, inner);
    return [{ kind: "box", box: { ...shell, content: this.contentOf(items, style.text) } }];
  }

  /** The frame a <video> shows now: playback starts at `start` (scene frames) and runs through
   *  the file from `in` to `out` at `speed`, optionally reversed, looped or frozen. */
  private videoPicture(props: PropRecord): Picture {
    if (this.sampling) throw new EvalError("<video> can't go inside <MotionBlur>: footage has its own blur. Put it beside the MotionBlur.");
    const src = props["src"];
    if (!isVideoAsset(src)) throw new EvalError("<video> needs src={a video asset}.");
    const num = (key: string, fallback: number) => {
      const v = props[key];
      if (v === undefined) return fallback;
      if (typeof v !== "number" || !Number.isFinite(v)) throw new EvalError(`<video> ${key} must be a number.`);
      return v;
    };
    const startAt = props["start"];
    const start = startAt === undefined ? 0 : isAt(startAt) ? frameOf(startAt) : Number.NaN;
    if (Number.isNaN(start)) throw new EvalError("<video> start must be a frame or a cue.");
    const from = num("in", 0), to = num("out", Infinity), speed = num("speed", 1);
    if (!(speed > 0)) throw new EvalError("<video> speed must be above 0 (use reverse for backwards).");
    const played = (Math.max(0, this.frame - start) / this.env.fps) * speed;
    const length = to - from;
    const seconds = props["freeze"] === true
      ? from
      : props["loop"] === true && Number.isFinite(length) && length > 0
        ? from + (played % length)
        : props["reverse"] === true && Number.isFinite(to)
          ? Math.max(from, to - played)
          : Math.min(to, from + played);
    return { kind: "video", asset: src, frame: this.env.videoFrame(src.name, seconds) };
  }

  private contentOf(items: ReadonlyArray<Item>, text: TextStyle): Box["content"] {
    if (items.length > 0 && items.every((i) => i.kind === "inline")) return this.paragraph(items);
    return { kind: "boxes", children: this.asBoxes(items, text) };
  }

  private paragraph(items: ReadonlyArray<Item>): Box["content"] {
    const owners: Array<Owner> = [];
    const runs: Array<Run> = [];
    let caret: Caret | null = null;
    for (const item of items) {
      if (item.kind !== "inline") continue;
      const base = owners.length;
      owners.push(...item.owners);
      runs.push(...item.runs.map((r) => ({ ...r, owner: r.owner >= 0 ? r.owner + base : -1 })));
      caret = item.caret ?? caret;
    }
    return { kind: "text", runs, owners, caret, say: null };
  }

  /** Mixed content: consecutive inline items become anonymous paragraph boxes. */
  private asBoxes(items: ReadonlyArray<Item>, text: TextStyle): ReadonlyArray<Box> {
    const out: Array<Box> = [];
    let pending: Array<Item> = [];
    const flush = () => {
      if (pending.length > 0 && !pending.every(isWhitespace)) {
        out.push({ tag: "anon", id: null, morph: null, hovered: null, pressed: null, pose: rest, screen: false, grow: 1, style: defaults(text, "block"), content: this.paragraph(pending) });
      }
      pending = [];
    };
    for (const item of items) {
      if (item.kind === "inline") { pending.push(item); continue; }
      flush();
      out.push(item.box);
    }
    flush();
    return out;
  }

  private show(s: ShowNode, ctx: Ctx): ReadonlyArray<Item> {
    const f = this.frame, fps = this.env.fps;
    const from = s.from === null ? -Infinity : frameOf(s.from);
    const until = s.until === null ? Infinity : frameOf(s.until);
    const enter = enterSpec(s.enter), exit = exitSpec(s.exit);
    if (f >= until + exitLength(exit)) return [];
    const keys = new Set<string>();
    this.keyStack.push(keys);
    const out: Array<Item> = [];
    flatten(s.children).forEach((child, i) => {
      const start = from + i * s.stagger;
      if (f < start) return;
      const pose = composePose(composePose(ctx.pose, enterPose(enter, f - start, fps)), exitPose(exit, f - until));
      // Expanding: the children open their space on the way in, and close it while they exit.
      const leaving = exitLength(exit) > 0 ? easeOf("glide")((f - until) / exitLength(exit)) : 0;
      const open = s.expand > 0 ? easeOf("glide")((f - start) / s.expand) * (1 - leaving) : 1;
      out.push(...this.walk(child, { text: ctx.text, pose, grow: ctx.grow * open }));
    });
    this.keyStack.pop();
    if (keys.size > 0 && f >= from && f < from + s.morphFrames && Number.isFinite(from)) this.switches.push({ at: from, frames: s.morphFrames, keys });
    return out;
  }

  private pointerNode(p: PointerNode): ReadonlyArray<Item> {
    if (this.sampling) throw new EvalError("<Pointer> can't go inside <MotionBlur>: it belongs to the scene.");
    const steps = nodesOf(p.steps);
    const moves = steps.flatMap((s) => (s.kind === "move" ? [s] : []));
    const clicks = steps.flatMap((s) => (s.kind === "click" ? [s] : []));
    this.pointer = { node: p, moves, clicks };
    if (p.sound) for (const c of clicks) this.sound("click", frameOf(c.at));
    return [];
  }

  private typing(t: TypingNode, ctx: Ctx): ReadonlyArray<Item> {
    const style = t.style ? textStyleOf(t.style, ctx.text, "span") : ctx.text;
    const plan = schedule(t.text, t.follow, t.at, t.cps, this.env.fps);
    if (t.keys) for (const k of plan.keys) this.sound("key", k);
    const { visible, laid } = typedAt(t.text, plan, this.frame);
    this.noteKey(t.morph);
    const owners: ReadonlyArray<Owner> = t.id !== null || t.morph !== null ? [{ id: t.id, morph: t.morph }] : [];
    const lastTime = plan.times[plan.times.length - 1] ?? 0;
    // The caret is solid while typing, then blinks once a second.
    const since = this.frame - lastTime;
    const caretOn = !t.caret ? 0 : since < this.env.fps * 0.5 ? 1 : Math.floor((since / this.env.fps) * 2) % 2 === 0 ? 1 : 0;
    return [{
      kind: "inline",
      runs: [{ text: t.text.slice(0, Math.max(laid, 0)), style, owner: owners.length > 0 ? 0 : -1, visible }],
      owners,
      caret: t.caret ? { color: style.color, opacity: caretOn } : null,
    }];
  }

  /** Says that share a parent are matched against the voice in order; each one leaves just
   *  before the next one's first word. */
  private sayGroup(says: ReadonlyArray<SayNode>, ctx: Ctx): ReadonlyArray<Item> {
    const fps = this.env.fps;
    const matched = says.map((say) => {
      const voice = say.voice;
      // Matching starts at the narration's first word heard in this scene (a little before 0).
      let cursor = this.sayCursors.get(voice) ?? Math.max(0, voice.words.findIndex((w) => w.start >= -15));
      const text = flatten(say.children).map((c) => (typeof c === "string" ? c : textOf(c))).join("");
      const starts: Array<number> = [];
      for (const key of keysOfWords(text)) {
        let found = -1;
        for (let i = cursor; i < Math.min(voice.words.length, cursor + 12); i++) if (voice.words[i]?.key === key) { found = i; break; }
        const word = found >= 0 ? voice.words[found] : undefined;
        if (word) { starts.push(word.start); cursor = found + 1; }
        else starts.push((starts[starts.length - 1] ?? this.frame) + 6);
      }
      this.sayCursors.set(voice, cursor);
      return { say, starts };
    });
    const out: Array<Item> = [];
    matched.forEach(({ say, starts }, i) => {
      const enter = enterSpec(say.enter), exit = exitSpec(say.exit);
      const nextStart = matched[i + 1]?.starts[0];
      const leaveAt = say.until !== null ? frameOf(say.until) : nextStart !== undefined ? nextStart - exitLength(exit) - 2 : Infinity;
      const first = starts[0] ?? 0;
      // Words land a couple of frames before they are heard, which reads as in sync.
      const lead = 2;
      if (this.frame < first - lead || this.frame >= leaveAt + exitLength(exit)) return;
      const words = starts.map((s) => enterPose(enter, this.frame - (s - lead), fps));
      const state: SayState = { words };
      const text = textStyleOf(say.style, ctx.text, "div");
      const inner = this.children(say.children, { text, pose: rest, grow: 1 });
      const content = this.paragraph(inner);
      const style = computeStyle(say.style, ctx.text, "div");
      const box: Box = {
        tag: "say", id: null, morph: null, hovered: null, pressed: null, screen: false, grow: 1,
        pose: composePose(ctx.pose, exitPose(exit, this.frame - leaveAt)),
        style: { ...style, text: { ...style.text, textAlign: say.style && "textAlign" in say.style ? style.text.textAlign : "center" } },
        content: content.kind === "text" ? { ...content, say: state } : content,
      };
      out.push({ kind: "box", box });
    });
    return out;
  }

  private fill(f: Extract<Node, { kind: "fill" }>, ctx: Ctx): ReadonlyArray<Item> {
    const from = f.from === null ? -Infinity : frameOf(f.from);
    if (this.frame < from) return [];
    const morph = this.sampling ? null : f.morph;
    this.noteKey(morph);
    const pose = composePose(ctx.pose, enterPose(enterSpec(f.enter), this.frame - from, this.env.fps));
    const style = computeStyle({ position: "absolute", inset: 0, background: f.color }, ctx.text, "div");
    return [{ kind: "box", box: { tag: "fill", id: null, morph, hovered: null, pressed: null, pose, screen: true, grow: 1, style, content: { kind: "boxes", children: [] } } }];
  }

  private mask(m: MaskNode, ctx: Ctx): ReadonlyArray<Item> {
    const style = computeStyle({ position: "absolute", inset: 0, ...m.style }, ctx.text, "div");
    const inner: Ctx = { text: style.text, pose: rest, grow: 1 };
    const part = (content: ReadonlyArray<Child>, tag: string): Box => ({
      tag, id: null, morph: null, hovered: null, pressed: null, pose: rest, screen: false, grow: 1,
      style: computeStyle({ position: "absolute", inset: 0, display: "stack" }, style.text, "div"),
      content: { kind: "boxes", children: this.asBoxes(this.children(content, inner), style.text) },
    });
    const box: Box = {
      tag: "mask", id: null, morph: null, hovered: null, pressed: null, pose: ctx.pose, screen: false, grow: ctx.grow, style,
      content: { kind: "boxes", children: [part(m.children, "mask-content"), part([m.by], "mask-shape")] },
      group: { kind: "mask", invert: m.invert },
    };
    return [{ kind: "box", box }];
  }

  /** The same content at several moments around this frame, centered on it. Each sample has its own
   *  evaluator at its own time. Only the middle one's sounds count: the rest are the same sounds. */
  private motionBlur(n: MotionBlurNode, ctx: Ctx): ReadonlyArray<Item> {
    if (!(n.shutter >= 0 && n.shutter <= 720)) throw new EvalError(`<MotionBlur> shutter: expected 0 to 720 degrees, got ${n.shutter}.`);
    if (!Number.isInteger(n.samples) || n.samples < 2 || n.samples > 64) throw new EvalError(`<MotionBlur> samples: expected a whole number from 2 to 64, got ${n.samples}.`);
    const style = computeStyle({ position: "absolute", inset: 0, ...n.style }, ctx.text, "div");
    const inner: Ctx = { text: style.text, pose: rest, grow: 1 };
    const open = n.shutter / 360;
    const children = Array.from({ length: n.samples }, (_, i): Box => {
      const at = this.frame + (i / (n.samples - 1) - 0.5) * open;
      const ev = new Evaluator(at, this.env, i === n.samples >> 1 ? this : null);
      const items = withTime(timeAt(at, this.env.fps), () => ev.children([node({ kind: "component", name: "MotionBlur", render: n.render })], inner));
      return {
        tag: "motion-sample", id: null, morph: null, hovered: null, pressed: null, pose: rest, screen: false, grow: 1,
        style: computeStyle({ position: "absolute", inset: 0, display: "stack" }, style.text, "div"),
        content: { kind: "boxes", children: ev.asBoxes(items, style.text) },
      };
    });
    const box: Box = {
      tag: "motion-blur", id: null, morph: null, hovered: null, pressed: null, pose: ctx.pose, screen: false, grow: ctx.grow, style,
      content: { kind: "boxes", children }, group: { kind: "samples" },
    };
    return [{ kind: "box", box }];
  }

  private center(styleRecord: Readonly<Record<string, unknown>> | null, children: ReadonlyArray<Child>, ctx: Ctx): ReadonlyArray<Item> {
    const style = computeStyle(styleRecord, ctx.text, "div");
    const inner: Ctx = { text: style.text, pose: rest, grow: 1 };
    const list = flatten(children).flatMap((c): ReadonlyArray<Node | string> => (typeof c !== "string" && c.kind === "component" ? nodesOf([c.render()]) : [c]));
    const says = list.flatMap((c) => (typeof c !== "string" && c.kind === "say" ? [c] : []));
    const items = [...this.sayGroup(says, inner), ...list.filter((c) => typeof c === "string" || c.kind !== "say").flatMap((c) => this.walk(c, inner))];
    const boxes = this.asBoxes(items, style.text);
    const box: Box = {
      tag: "center", id: null, morph: null, hovered: null, pressed: null, pose: ctx.pose, screen: false, grow: ctx.grow,
      style: { ...style, display: "stack", position: "absolute", top: { kind: "px", v: 0 }, left: { kind: "px", v: 0 }, right: { kind: "px", v: 0 }, bottom: { kind: "px", v: 0 }, align: "center", justifyItems: "center" },
      content: { kind: "boxes", children: boxes },
    };
    return [{ kind: "box", box }];
  }
}

const rootTextFallback: TextStyle = rootText;

const point = (v: unknown): readonly [number, number] | null =>
  Array.isArray(v) && v.length === 2 && typeof v[0] === "number" && Number.isFinite(v[0]) && typeof v[1] === "number" && Number.isFinite(v[1]) ? [v[0], v[1]] : null;

function cornersOf(v: unknown, style: Computed, tag: string): Quad | undefined {
  if (v === undefined) return undefined;
  const list: ReadonlyArray<unknown> = Array.isArray(v) ? v : [];
  const [a, b, c, d] = list.map(point);
  if (list.length !== 4 || !a || !b || !c || !d) throw new StyleError(`<${tag}> corners: expected four [x, y] points, top left, top right, bottom right, bottom left; got ${JSON.stringify(v)}.`);
  if (style.transform.turn !== 0 || style.transform.tilt !== 0) throw new StyleError(`<${tag}> has corners and turn or tilt: corners already say where it lands, so remove turn and tilt.`);
  return [a, b, c, d];
}

const CAPS: ReadonlyArray<StrokeCap> = ["butt", "round", "square"];
const JOINS: ReadonlyArray<StrokeJoin> = ["miter", "round", "bevel"];

function oneOf<T extends string>(v: unknown, options: ReadonlyArray<T>, fallback: T, what: string): T {
  if (v === undefined) return fallback;
  const found = options.find((o) => o === v);
  if (found === undefined) throw new StyleError(`<path> ${what}: expected one of ${options.join(", ")}, got ${JSON.stringify(v)}.`);
  return found;
}

function trimOf(v: unknown): readonly [number, number] {
  if (v === undefined) return [0, 1];
  if (typeof v === "number" && Number.isFinite(v)) return [0, v];
  if (Array.isArray(v) && v.length === 2 && typeof v[0] === "number" && Number.isFinite(v[0]) && typeof v[1] === "number" && Number.isFinite(v[1])) return [v[0], v[1]];
  throw new StyleError(`<path> trim: expected a fraction or [from, to], got ${JSON.stringify(v)}.`);
}

/** One `<path>`, its props read once. Paths aren't styled elements, so this is their boundary. */
function pathOf(props: PropRecord, text: TextStyle): SvgPath {
  const d = props["d"], fill = props["fill"], rule = props["fillRule"], stroke = props["stroke"], width = props["strokeWidth"];
  if (typeof d !== "string") throw new StyleError("<path> needs d.");
  if (stroke !== undefined && typeof stroke !== "string") throw new StyleError("<path> stroke: expected a color.");
  if (width !== undefined && (typeof width !== "number" || !Number.isFinite(width) || width < 0)) throw new StyleError(`<path> strokeWidth: expected a number of at least 0, got ${JSON.stringify(width)}.`);
  if (props["trim"] !== undefined && stroke === undefined) throw new StyleError("<path> trim needs a stroke: it says how much of the outline to draw.");
  return {
    verbs: parsePath(d),
    fill: fill === "none" ? null : typeof fill === "string" ? parseColor(fill) : stroke === undefined ? text.color : null,
    rule: rule === "evenodd" ? "evenodd" : "nonzero",
    stroke: stroke === undefined ? null : {
      color: parseColor(stroke),
      width: width ?? 1,
      cap: oneOf(props["strokeCap"], CAPS, "butt", "strokeCap"),
      join: oneOf(props["strokeJoin"], JOINS, "miter", "strokeJoin"),
      trim: trimOf(props["trim"]),
    },
  };
}

function textOf(n: Node): string {
  switch (n.kind) {
    case "element": case "fragment": return flatten(n.children).map((c) => (typeof c === "string" ? c : textOf(c))).join("");
    case "component": return flatten([n.render()]).map((c) => (typeof c === "string" ? c : textOf(c))).join("");
    default: return "";
  }
}

const keysOfWords = (text: string) => text.split(/\s+/).flatMap((w) => keysOf(w).slice(0, 1));
