import type { PathVerb } from "../text/font-types.ts";
import { cos, PI, sin } from "@tongue-core/film/model";
import { StyleError } from "./parse.ts";

// SVG path data (`d`) to absolute path verbs. Arcs become cubic Béziers.

const cache = new Map<string, ReadonlyArray<PathVerb>>();

export function parsePath(d: string): ReadonlyArray<PathVerb> {
  const hit = cache.get(d);
  if (hit) return hit;
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const out: Array<PathVerb> = [];
  let i = 0;
  let cmd = "";
  let x = 0, y = 0, sx = 0, sy = 0;
  let lastCtrl: { x: number; y: number; kind: "cubic" | "quad" | null } = { x: 0, y: 0, kind: null };
  const num = () => {
    const t = tokens[i++];
    const v = t === undefined ? NaN : parseFloat(t);
    if (!Number.isFinite(v)) throw new StyleError(`Bad path data near token ${i} in "${d.slice(0, 40)}…".`);
    return v;
  };
  const isNum = () => {
    const t = tokens[i];
    return t !== undefined && !/^[a-zA-Z]$/.test(t);
  };
  while (i < tokens.length) {
    const t = tokens[i];
    if (t !== undefined && /^[a-zA-Z]$/.test(t)) { cmd = t; i++; }
    else if (cmd === "") throw new StyleError(`Path data must start with a command: "${d.slice(0, 40)}".`);
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    switch (cmd.toUpperCase()) {
      case "M": {
        x = ox + num(); y = oy + num(); sx = x; sy = y;
        out.push({ kind: "move", x, y });
        cmd = rel ? "l" : "L"; // extra pairs are line-tos
        lastCtrl = { x, y, kind: null };
        break;
      }
      case "L": x = ox + num(); y = oy + num(); out.push({ kind: "line", x, y }); lastCtrl = { x, y, kind: null }; break;
      case "H": x = ox + num(); out.push({ kind: "line", x, y }); lastCtrl = { x, y, kind: null }; break;
      case "V": y = oy + num(); out.push({ kind: "line", x, y }); lastCtrl = { x, y, kind: null }; break;
      case "C": {
        const c1x = ox + num(), c1y = oy + num(), c2x = ox + num(), c2y = oy + num();
        x = ox + num(); y = oy + num();
        out.push({ kind: "cubic", c1x, c1y, c2x, c2y, x, y });
        lastCtrl = { x: c2x, y: c2y, kind: "cubic" };
        break;
      }
      case "S": {
        const c1x = lastCtrl.kind === "cubic" ? 2 * x - lastCtrl.x : x, c1y = lastCtrl.kind === "cubic" ? 2 * y - lastCtrl.y : y;
        const c2x = ox + num(), c2y = oy + num();
        x = ox + num(); y = oy + num();
        out.push({ kind: "cubic", c1x, c1y, c2x, c2y, x, y });
        lastCtrl = { x: c2x, y: c2y, kind: "cubic" };
        break;
      }
      case "Q": {
        const cx = ox + num(), cy = oy + num();
        x = ox + num(); y = oy + num();
        out.push({ kind: "quad", cx, cy, x, y });
        lastCtrl = { x: cx, y: cy, kind: "quad" };
        break;
      }
      case "T": {
        const cx = lastCtrl.kind === "quad" ? 2 * x - lastCtrl.x : x, cy = lastCtrl.kind === "quad" ? 2 * y - lastCtrl.y : y;
        x = ox + num(); y = oy + num();
        out.push({ kind: "quad", cx, cy, x, y });
        lastCtrl = { x: cx, y: cy, kind: "quad" };
        break;
      }
      case "A": {
        const rx = num(), ry = num(), rot = num(), large = num(), sweep = num();
        const ex = ox + num(), ey = oy + num();
        out.push(...arc(x, y, rx, ry, rot, large !== 0, sweep !== 0, ex, ey));
        x = ex; y = ey;
        lastCtrl = { x, y, kind: null };
        break;
      }
      case "Z": out.push({ kind: "close" }); x = sx; y = sy; lastCtrl = { x, y, kind: null }; break;
      default: throw new StyleError(`Unknown path command "${cmd}".`);
    }
    if (cmd.toUpperCase() === "Z" && isNum()) throw new StyleError("Numbers after Z in path data.");
  }
  cache.set(d, out);
  return out;
}

/** An elliptical arc as cubic Béziers (endpoint parameterization per the SVG spec, F.6.5). */
function arc(x1: number, y1: number, rxIn: number, ryIn: number, rotDeg: number, large: boolean, sweep: boolean, x2: number, y2: number): ReadonlyArray<PathVerb> {
  if (rxIn === 0 || ryIn === 0) return [{ kind: "line", x: x2, y: y2 }];
  const phi = (rotDeg * PI) / 180;
  const cp = cos(phi), sp = sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cp * dx + sp * dy, y1p = -sp * dx + cp * dy;
  let rx = Math.abs(rxIn), ry = Math.abs(ryIn);
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { const s = Math.sqrt(lambda); rx *= s; ry *= s; }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coef = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (coef * rx * y1p) / ry, cyp = (-coef * ry * x1p) / rx;
  const cx = cp * cxp - sp * cyp + (x1 + x2) / 2, cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy, len = Math.sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy));
    const a = acos(Math.max(-1, Math.min(1, dot / len)));
    return ux * vy - uy * vx < 0 ? -a : a;
  };
  const t1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * PI;
  if (sweep && dt < 0) dt += 2 * PI;
  const segments = Math.ceil(Math.abs(dt) / (PI / 2));
  const step = dt / segments;
  const k = (4 / 3) * tanQuarter(step);
  const out: Array<PathVerb> = [];
  let t = t1;
  const point = (a: number) => ({ x: cx + rx * cos(a) * cp - ry * sin(a) * sp, y: cy + rx * cos(a) * sp + ry * sin(a) * cp });
  const deriv = (a: number) => ({ x: -rx * sin(a) * cp - ry * cos(a) * sp, y: -rx * sin(a) * sp + ry * cos(a) * cp });
  for (let s = 0; s < segments; s++) {
    const a = t, b = t + step;
    const p0 = point(a), p1 = point(b), d0 = deriv(a), d1 = deriv(b);
    out.push({ kind: "cubic", c1x: p0.x + k * d0.x, c1y: p0.y + k * d0.y, c2x: p1.x - k * d1.x, c2y: p1.y - k * d1.y, x: s === segments - 1 ? x2 : p1.x, y: s === segments - 1 ? y2 : p1.y });
    t = b;
  }
  return out;
}

const tanQuarter = (a: number) => sin(a / 4) / cos(a / 4);

/** acos by bisection on cos (deterministic, only used for arc setup). */
function acos(v: number): number {
  let lo = 0, hi = PI;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (cos(mid) > v) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** "minX minY width height" */
export function parseViewBox(s: string): readonly [number, number, number, number] {
  const parts = s.trim().split(/[\s,]+/).map(Number);
  const [a, b, c, e] = parts;
  if (parts.length !== 4 || a === undefined || b === undefined || c === undefined || e === undefined || parts.some((n) => !Number.isFinite(n))) throw new StyleError(`viewBox "${s}" must be four numbers.`);
  return [a, b, c, e];
}
