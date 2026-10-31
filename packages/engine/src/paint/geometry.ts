import { cos, radians, sin } from "@tongue-core/film/model";
import type { Affine, Homography, Rect } from "./list.ts";

// 2D affine transforms (x' = a·x + c·y + e, y' = b·x + d·y + f), rectangles, and the projective
// maps used for perspective (turn/tilt).

export const identity: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

/** m ∘ n: apply n first, then m. */
export const mul = (m: Affine, n: Affine): Affine => ({
  a: m.a * n.a + m.c * n.b,
  b: m.b * n.a + m.d * n.b,
  c: m.a * n.c + m.c * n.d,
  d: m.b * n.c + m.d * n.d,
  e: m.a * n.e + m.c * n.f + m.e,
  f: m.b * n.e + m.d * n.f + m.f,
});

export const translate = (x: number, y: number): Affine => ({ a: 1, b: 0, c: 0, d: 1, e: x, f: y });
export const scaling = (sx: number, sy: number = sx): Affine => ({ a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 });
export const rotation = (degrees: number): Affine => {
  const r = radians(degrees);
  const cs = cos(r), sn = sin(r);
  return { a: cs, b: sn, c: -sn, d: cs, e: 0, f: 0 };
};

export const apply = (m: Affine, x: number, y: number) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f });

/** Scale, rotate about a point (CSS transform-origin). */
export function about(cx: number, cy: number, scale: number, rotate: number): Affine {
  let m = translate(cx, cy);
  if (rotate !== 0) m = mul(m, rotation(rotate));
  if (scale !== 1) m = mul(m, scaling(scale));
  return mul(m, translate(-cx, -cy));
}

/** The transform that maps rectangle `from` onto rectangle `to`. */
export const fitRect = (from: Rect, to: Rect): Affine => {
  const sx = from.w === 0 ? 1 : to.w / from.w, sy = from.h === 0 ? 1 : to.h / from.h;
  return { a: sx, b: 0, c: 0, d: sy, e: to.x - from.x * sx, f: to.y - from.y * sy };
};

/** Bounding box of a rectangle after a transform. */
export function bounds(m: Affine, r: Rect): Rect {
  const pts = [apply(m, r.x, r.y), apply(m, r.x + r.w, r.y), apply(m, r.x, r.y + r.h), apply(m, r.x + r.w, r.y + r.h)];
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export const lerpRect = (a: Rect, b: Rect, t: number): Rect => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });

export function union(a: Rect | null, b: Rect): Rect {
  if (!a) return b;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export const inflate = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });

export const contains = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

/** Uniform scale of an affine (for radii and blur under a camera). */
export const scaleOf = (m: Affine) => Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));

/** Projective map taking the unit square's corners to a quad (Heckbert). */
function squareToQuad(q: ReadonlyArray<{ readonly x: number; readonly y: number }>): Homography {
  const [p0, p1, p2, p3] = q;
  if (!p0 || !p1 || !p2 || !p3) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const sx = p0.x - p1.x + p2.x - p3.x, sy = p0.y - p1.y + p2.y - p3.y;
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) return [p1.x - p0.x, p3.x - p0.x, p0.x, p1.y - p0.y, p3.y - p0.y, p0.y, 0, 0, 1];
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h, 1];
}

const h3 = (m: Homography, i: number) => m[i] ?? 0;

function mulH(m: Homography, n: Homography): Homography {
  const out: Array<number> = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push(h3(m, r * 3) * h3(n, c) + h3(m, r * 3 + 1) * h3(n, 3 + c) + h3(m, r * 3 + 2) * h3(n, 6 + c));
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 1] = out;
  return [a, b, c, d, e, f, g, h, i];
}

export interface Point { readonly x: number; readonly y: number }

/** The homography taking a rect's corners (top left, clockwise) to a quad's. */
function rectMap(r: Rect, quad: ReadonlyArray<Point>): Homography {
  // Compose: rect → unit square, then unit square → quad.
  const toUnit: Homography = [1 / r.w, 0, -r.x / r.w, 0, 1 / r.h, -r.y / r.h, 0, 0, 1];
  return mulH(squareToQuad(quad), toUnit);
}

/** The rect → quad homography for a CSS rotateY(turn)/rotateX(tilt) with perspective `depth`, in
 *  the same coordinate space. It pivots on `pivot` and looks at `vanish`, both by default the
 *  rect's center. */
export function perspective(r: Rect, turn: number, tilt: number, depth: number, pivot?: Point, vanish?: Point): Homography {
  const center = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  const { x: px, y: py } = pivot ?? center;
  const { x: vx, y: vy } = vanish ?? center;
  const ty = radians(turn), tx = radians(tilt);
  const project = (x: number, y: number) => {
    const lx = x - px, ly = y - py;
    // rotateY then rotateX, like `rotateY(turn) rotateX(tilt)`.
    const x1 = lx * cos(ty), z1 = -lx * sin(ty);
    const y2 = ly * cos(tx) - z1 * sin(tx), z2 = ly * sin(tx) + z1 * cos(tx);
    const w = 1 - z2 / depth;
    return { x: vx + (px + x1 - vx) / w, y: vy + (py + y2 - vy) / w };
  };
  return rectMap(r, [project(r.x, r.y), project(r.x + r.w, r.y), project(r.x + r.w, r.y + r.h), project(r.x, r.y + r.h)]);
}

/** The homography putting a rect on a four-sided shape; null when the shape has collapsed to a
 *  line or a point, which nothing can be drawn on. */
export function ontoQuad(r: Rect, quad: ReadonlyArray<Point>): Homography | null {
  if (!(r.w > 0) || !(r.h > 0)) return null;
  const m = rectMap(r, quad);
  return m.every((v) => Number.isFinite(v)) ? m : null;
}
