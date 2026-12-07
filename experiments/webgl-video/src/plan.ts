import { safeId } from "./assets.ts";
import type { CameraNode, Child, FilmNode, LookNode, Node, ObjectNode, ShotNode, TextNode } from "./markup.ts";
import { clamp, smooth } from "./motion.ts";

function list(child: Child): child is readonly Child[] {
  return Array.isArray(child);
}

export function children(child: Child): readonly Node[] {
  if (!child) return [];
  return list(child) ? child.flatMap(children) : [child];
}

export function isObject(node: Node): node is ObjectNode {
  return node.kind === "model" || node.kind === "light" || node.kind === "shape"
    || node.kind === "group" || node.kind === "ripples" || node.kind === "dust";
}

export function film(child: Child): FilmNode {
  if (child && !list(child) && child.kind === "film") return child;
  throw new Error("Expected a Film at the root");
}

export function shot(child: Child): ShotNode {
  if (child && !list(child) && child.kind === "shot") return child;
  throw new Error("Expected a Shot");
}

export type PlannedShot = {
  readonly id: string;
  readonly start: number;
  readonly frames: number;
  readonly overlap: number;
  readonly camera: CameraNode;
  readonly look: LookNode;
  readonly objects: readonly ObjectNode[];
  readonly text: readonly TextNode[];
};
export type Plan = {
  readonly id: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly frames: number;
  readonly shots: readonly PlannedShot[];
  readonly score: FilmNode["props"]["score"];
};

export function planFilm(root: FilmNode): Plan {
  const { id, title, width, height, fps = 30, score } = root.props;
  safeId(id);
  if (![width, height].every(size => Number.isInteger(size) && size > 0 && size <= 4096 && size % 2 === 0)) {
    throw new Error(id + " requires even frame dimensions from 2 to 4096");
  }
  if (!Number.isInteger(fps) || fps < 1 || fps > 120) throw new Error(id + " has an invalid frame rate");

  let end = 0;
  const shots: PlannedShot[] = [];
  const ids = new Set<string>();
  for (const node of children(root.props.children)) {
    if (node.kind !== "shot") throw new Error(id + " can only contain shots");
    const shotId = safeId(node.props.id);
    if (ids.has(shotId)) throw new Error(id + " has duplicate shot " + shotId);
    ids.add(shotId);
    const frames = Math.round(node.props.seconds * fps);
    const overlap = Math.round((node.props.dissolve ?? 0) * fps);
    const previous = shots.at(-1);
    if (!Number.isSafeInteger(frames) || frames < 1 || !Number.isSafeInteger(overlap)
        || overlap < 0 || overlap >= frames || overlap > (previous ? previous.frames - previous.overlap - 1 : 0)) {
      throw new Error(shotId + " has an invalid duration or dissolve");
    }
    const elements = children(node.props.children);
    const cameras = elements.filter(element => element.kind === "camera");
    const looks = elements.filter(element => element.kind === "look");
    const [camera] = cameras;
    const [look] = looks;
    if (cameras.length !== 1 || looks.length !== 1 || !camera || !look) throw new Error(shotId + " requires one Camera and one Look");
    if (look.props.exposure !== undefined && (!Number.isFinite(look.props.exposure) || look.props.exposure <= 0)) {
      throw new Error(shotId + " requires a positive finite exposure");
    }
    const text = elements.filter(element => element.kind === "text");
    const objects = elements.filter(isObject);
    if (objects.length + text.length + 2 !== elements.length) throw new Error(shotId + " contains an invalid child");
    const start = end - overlap;
    shots.push({ id: shotId, start, frames, overlap, camera, look, objects, text });
    end = start + frames;
  }
  if (!shots.length) throw new Error(id + " has no shots");
  return { id, title, width, height, fps, frames: end, shots, score };
}

export function layersAt(plan: Plan, frame: number) {
  const active = plan.shots.filter(current => frame >= current.start && frame < current.start + current.frames);
  return active.map((current, index) => {
    const local = frame - current.start;
    return {
      shot: current,
      sec: local / plan.fps,
      progress: clamp(local / Math.max(1, current.frames - 1)),
      opacity: index === 0 ? 1 : smooth((local + 1) / (current.overlap + 1)),
    };
  });
}
