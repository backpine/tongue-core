import type { FilmPlan } from "@tongue-core/film";
import { Effect } from "effect";
import { InvalidRequest } from "./errors.ts";

// Where in a film, as people and agents write it: a frame ("90"), seconds ("3s", "2.5s"), a share
// of the film ("50%"), a clip by id ("site": its first frame) or a point inside one ("site+30",
// "site+1.5s"). "end" is the film's length (as the end of a range; as a frame to draw, its last).
// What any command line, form or API over the SDK reads `--from`, `--to` and `--at` with.

/** What points are read against: a planned film's rate, length and clips. */
export type Planned = Pick<FilmPlan, "fps" | "length" | "tracks">;

const refuse = (message: string) => new InvalidRequest({ message });

/** A clip's frames: [first, end), the frames on which it is on screen. */
export const clipRange = Effect.fnUntraced(function* (plan: Planned, id: string) {
  const clip = plan.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
  if (!clip) return yield* refuse(`There is no clip "${id}" in the film (clips: ${plan.tracks.flatMap((t) => t.clips.map((c) => c.id)).join(", ")}).`);
  const range: { readonly from: number; readonly to: number } = { from: Math.max(0, Math.ceil(clip.start - 1e-6)), to: Math.ceil(clip.end - 1e-6) };
  return range;
});

/** "90", "3s" or "50%" (of `whole` frames) as frames; null when `text` is none of those. */
const amount = Effect.fnUntraced(function* (text: string, plan: Planned, whole: number) {
  const match = /^(\d+(?:\.\d+)?)(s|%)?$/.exec(text);
  if (!match) return null;
  const n = Number(match[1]);
  const unit = match[2];
  if (unit === "s") return Math.round(n * plan.fps);
  if (unit === "%") return Math.round((n / 100) * whole);
  if (!Number.isInteger(n)) return yield* refuse(`"${text}" isn't a whole frame; write seconds as "${text}s".`);
  return n;
});

/** A point in the film, as a frame: where a range starts or ends ("end" is the film's length). */
export const parsePoint = Effect.fnUntraced(function* (plan: Planned, text: string) {
  const t = text.trim();
  if (t === "end") return plan.length;
  const plain = yield* amount(t, plan, plan.length);
  if (plain !== null) return plain;
  const inClip = /^([A-Za-z_][\w.-]*?)(?:\+(.+))?$/.exec(t);
  if (inClip) {
    const range = yield* clipRange(plan, inClip[1] ?? "");
    const offset = inClip[2] === undefined ? 0 : yield* amount(inClip[2], plan, range.to - range.from);
    if (offset === null) return yield* refuse(`"${text}": after "+" write frames (30), seconds (1.5s) or a share of the clip (50%).`);
    return range.from + offset;
  }
  return yield* refuse(`"${text}" isn't a point in the film: write a frame (90), seconds (3s), a share (50%) or a clip (site, site+30).`);
});

/** A frame to draw: a point, where the film's end ("end", "100%") is its last frame. */
export const parseFrame = Effect.fnUntraced(function* (plan: Planned, text: string) {
  const point = yield* parsePoint(plan, text);
  if (point === plan.length) return Math.max(0, plan.length - 1);
  if (point > plan.length) {
    const what = text.trim() === String(point) ? `Frame ${point} is` : `"${text}" is frame ${point},`;
    return yield* refuse(`${what} past the film's last frame (${plan.length - 1}).`);
  }
  return point;
});

/** The frames [from, to) a render covers: a clip's when `clip` is given, else the whole film, with
 *  `from` and `to` (points) moving either end. */
export const parseRange = Effect.fnUntraced(function* (plan: Planned, request: { readonly from?: string; readonly to?: string; readonly clip?: string }) {
  const base = request.clip === undefined ? { from: 0, to: plan.length } : yield* clipRange(plan, request.clip);
  const from = request.from === undefined ? base.from : yield* parsePoint(plan, request.from);
  const to = request.to === undefined ? base.to : yield* parsePoint(plan, request.to);
  const range: { readonly from: number; readonly to: number } = { from, to };
  return range;
});

/** `count` frames spread evenly over a film of `length` frames, first frame to last. */
export function spreadFrames(length: number, count: number): ReadonlyArray<number> {
  if (count <= 1 || length <= 1) return [0];
  const n = Math.min(count, length);
  return Array.from({ length: n }, (_, i) => Math.round((i * (length - 1)) / (n - 1)));
}

/** Every `step` frames from the first, plus the last. */
export function everyFrames(length: number, step: number): ReadonlyArray<number> {
  const out = Array.from({ length: Math.ceil(length / step) }, (_, i) => i * step);
  return out.at(-1) === length - 1 ? out : [...out, length - 1];
}
