import { node, sourceSeconds, trackAt, type BlendMode, type Child, type ClipPlan, type FilmPlan, type TransitionPlan } from "@tongue-core/film/model";
import { buildScene, type SceneEnv, type SceneFrame } from "../evaluate/scene-frame.ts";
import type { Picture } from "../evaluate/tree.ts";
import { identity, mul, translate } from "../paint/geometry.ts";
import type { Affine, Paint } from "../paint/list.ts";
import { parseColor } from "../style/parse.ts";
import { paintTransition } from "../paint/morph.ts";
import { premul, type Painter } from "../paint/paint.ts";

// Composes one frame of a film: every visual track, bottom to top. A track shows one clip, or two
// during a transition. Scene and inline clips are drawn as scenes at their own local frame; video
// and image clips fill the frame. Transitions blend the two clips: morph (keyed elements travel),
// fade, wipe, push.

/** A clip's picture at one of its frames. */
type ClipFrame =
  | { readonly kind: "scene"; readonly frame: SceneFrame }
  | { readonly kind: "media"; readonly picture: Picture; readonly fit: "cover" | "contain" };

/** The markup a scene or inline clip draws (scenes render inside the frame's time, so lazily). */
export function contentOf(clip: ClipPlan): ReadonlyArray<Child> | null {
  const s = clip.source;
  if (s.kind === "scene") return [node({ kind: "component", name: s.name, render: () => s.instance.render() })];
  if (s.kind === "inline") return s.children;
  return null;
}

export function clipFrame(clip: ClipPlan, local: number, env: SceneEnv): ClipFrame {
  const s = clip.source;
  const content = contentOf(clip);
  if (content) return { kind: "scene", frame: buildScene(content, local, env) };
  if (s.kind === "video") {
    const seconds = sourceSeconds(s, local, env.fps);
    return { kind: "media", picture: { kind: "video", asset: s.asset, frame: env.videoFrame(s.asset.name, seconds) }, fit: s.fit };
  }
  if (s.kind === "image") return { kind: "media", picture: { kind: "image", asset: s.asset }, fit: s.fit };
  throw new Error(`Clip "${clip.id}" plays audio; it has no picture.`);
}

/** Draws a clip's frame, faded by `alpha`, moved by `outer` (surface pixels). */
function draw(p: Painter, f: ClipFrame, env: SceneEnv, alpha: number, blend: BlendMode, outer: Affine = identity): void {
  if (alpha <= 0.001) return;
  const layered = alpha < 0.999 || blend !== "normal";
  if (layered) p.layer(p.surfaceRect(), { opacity: alpha, brightness: 1, saturate: 1, blur: 0, blend });
  if (f.kind === "scene") p.scene(f.frame, {}, outer);
  else p.imageRect(f.picture, { x: 0, y: 0, w: env.width, h: env.height }, mul(outer, p.device), f.fit, [0.5, 0.5], 0, 1);
  if (layered) p.popLayer();
}

function transition(p: Painter, t: TransitionPlan, from: ClipPlan, to: ClipPlan, fromLocal: number, toLocal: number, elapsed: number, progress: number, env: SceneEnv): void {
  const a = clipFrame(from, fromLocal, env);
  const b = clipFrame(to, toLocal, env);
  if (t.style === "morph" && a.kind === "scene" && b.kind === "scene" && from.opacity === 1 && to.opacity === 1 && from.blend === "normal" && to.blend === "normal") {
    paintTransition(p, a.frame, b.frame, { elapsed, frames: t.frames, progress, fps: env.fps, others: t.others });
    return;
  }
  const surface = p.surfaceRect();
  switch (t.style) {
    case "morph": // nothing keyed on one side (or a faded clip): a crossfade
    case "fade":
      draw(p, a, env, from.opacity, from.blend);
      draw(p, b, env, to.opacity * progress, to.blend);
      return;
    case "wipe": {
      draw(p, a, env, from.opacity, from.blend);
      const { w, h } = surface;
      const shown = t.direction === "left" ? { x: w * (1 - progress), y: 0, w: w * progress, h }
        : t.direction === "right" ? { x: 0, y: 0, w: w * progress, h }
        : t.direction === "up" ? { x: 0, y: h * (1 - progress), w, h: h * progress }
        : { x: 0, y: 0, w, h: h * progress };
      p.clipSurface(shown);
      draw(p, b, env, to.opacity, to.blend);
      p.unclip();
      return;
    }
    case "push": {
      // The incoming clip moves in from the side opposite `direction`, pushing the other out.
      const dx = t.direction === "left" ? -surface.w : t.direction === "right" ? surface.w : 0;
      const dy = t.direction === "up" ? -surface.h : t.direction === "down" ? surface.h : 0;
      draw(p, a, env, from.opacity, from.blend, translate(dx * progress, dy * progress));
      draw(p, b, env, to.opacity, to.blend, translate(-dx * (1 - progress), -dy * (1 - progress)));
      return;
    }
    case "dissolve": {
      // The outgoing clip stays whole; the incoming one shows through the noise, its edge on top.
      const stage = { x: 0, y: 0, w: env.width, h: env.height };
      const soft = 0.035;
      const ridged = t.dissolve.noise === "ridged";
      const threshold = -soft + (1 + 2 * soft) * progress;
      const noise = (band: boolean, width: number, color: { readonly r: number; readonly g: number; readonly b: number; readonly a: number }): Paint =>
        ({ kind: "noise", ridged, band, size: t.dissolve.size, threshold, soft: width, color });
      draw(p, a, env, from.opacity, from.blend);
      const plain = { opacity: 1, brightness: 1, saturate: 1, blur: 0 };
      p.layer(surface, plain);
      draw(p, b, env, to.opacity, to.blend);
      p.layer(surface, plain);
      p.fillStage(stage, noise(false, soft, { r: 1, g: 1, b: 1, a: 1 }));
      p.popMask(false);
      p.popLayer();
      const edge = t.dissolve.edge;
      if (edge !== null && progress > 0 && progress < 1) p.fillStage(stage, noise(true, soft * 2, premul(parseColor(edge))));
      return;
    }
  }
}

/** Paints `frame` of the film, every visual track bottom to top. */
export function composeFrame(p: Painter, plan: FilmPlan, frame: number, env: SceneEnv): void {
  for (const track of plan.tracks) {
    if (track.kind !== "visual") continue;
    const state = trackAt(track, frame);
    if (state.kind === "clip") draw(p, clipFrame(state.clip, state.local, env), env, state.clip.opacity, state.clip.blend);
    else if (state.kind === "transition") transition(p, state.transition, state.from, state.to, state.fromLocal, state.toLocal, state.elapsed, state.progress, env);
  }
}
