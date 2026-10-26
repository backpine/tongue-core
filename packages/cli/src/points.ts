// Where in a film, as people and agents write it: a frame ("90"), seconds ("3s", "2.5s"), a share
// of the film ("50%"), a clip by id ("site": its first frame) or a point inside one ("site+30",
// "site+1.5s"). "end" is the film's length (as the end of a range; as a frame to draw, its last).

export class PointError extends Error {
  override readonly name = "PointError";
}

/** What points are read against: a planned film's rate, length and clips. */
export interface Planned {
  readonly fps: number;
  readonly length: number;
  readonly tracks: ReadonlyArray<{ readonly clips: ReadonlyArray<{ readonly id: string; readonly start: number; readonly end: number }> }>;
}

/** A clip's frames: [first, end), the frames on which it is on screen. */
export function clipRange(id: string, plan: Planned): { readonly from: number; readonly to: number } {
  const clip = plan.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
  if (!clip) {
    const ids = plan.tracks.flatMap((t) => t.clips.map((c) => c.id));
    throw new PointError(`There is no clip "${id}" in the film (clips: ${ids.join(", ")}).`);
  }
  return { from: Math.max(0, Math.ceil(clip.start - 1e-6)), to: Math.ceil(clip.end - 1e-6) };
}

function amount(text: string, plan: Planned, whole: number): number | null {
  const match = /^(\d+(?:\.\d+)?)(s|%)?$/.exec(text);
  if (!match) return null;
  const n = Number(match[1]);
  const unit = match[2];
  if (unit === "s") return Math.round(n * plan.fps);
  if (unit === "%") return Math.round((n / 100) * whole);
  if (!Number.isInteger(n)) throw new PointError(`"${text}" isn't a whole frame; write seconds as "${text}s".`);
  return n;
}

export function parsePoint(text: string, plan: Planned): number {
  const t = text.trim();
  if (t === "end") return plan.length;
  const plain = amount(t, plan, plan.length);
  if (plain !== null) return plain;
  const inClip = /^([A-Za-z_][\w.-]*?)(?:\+(.+))?$/.exec(t);
  if (inClip) {
    const range = clipRange(inClip[1] ?? "", plan);
    const offset = inClip[2] === undefined ? 0 : amount(inClip[2], plan, range.to - range.from);
    if (offset === null) throw new PointError(`"${text}": after "+" write frames (30), seconds (1.5s) or a share of the clip (50%).`);
    return range.from + offset;
  }
  throw new PointError(`"${text}" isn't a point in the film: write a frame (90), seconds (3s), a share (50%) or a clip (site, site+30).`);
}

/** A frame to draw: a point, where the film's end ("end", "100%") is its last frame. */
export function parseFrame(text: string, plan: Planned): number {
  const point = parsePoint(text, plan);
  if (point === plan.length) return Math.max(0, plan.length - 1);
  if (point > plan.length) {
    const what = text.trim() === String(point) ? `Frame ${point} is` : `"${text}" is frame ${point},`;
    throw new PointError(`${what} past the film's last frame (${plan.length - 1}).`);
  }
  return point;
}

/** `count` frames spread evenly over the film, first frame to last. */
export function spread(length: number, count: number): ReadonlyArray<number> {
  if (count <= 1 || length <= 1) return [0];
  const n = Math.min(count, length);
  return Array.from({ length: n }, (_, i) => Math.round((i * (length - 1)) / (n - 1)));
}

/** Every `step` frames from the first, plus the last. */
export function every(length: number, step: number): ReadonlyArray<number> {
  const out = Array.from({ length: Math.ceil(length / step) }, (_, i) => i * step);
  return out.at(-1) === length - 1 ? out : [...out, length - 1];
}
