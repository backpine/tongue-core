import {
  BufferGeometry, Float32BufferAttribute, LatheGeometry, Vector2,
} from "three";

type Point = readonly [heightMm: number, radiusMm: number];
type Surface = { readonly name: string; readonly geometry: BufferGeometry };

export const optical = {
  glassIor: 1.52,
  fillIor: 1.3472,
  glassAbsorptionPerMeter: [138, 441, 1040],
  fillAbsorptionPerMeter: [0.08, 0.12, 0.21],
  fillMilliliters: 30,
};
const heightScale = 1.065;

export const finishes = [
  "Glass exterior", "Glass cavity", "Glass against liquid", "Liquid meniscus",
  "Polypropylene collar", "Rubber bulb", "Paper label", "Cap insert",
];

const exterior: readonly Point[] = [
  [1.18, 0], [1.12, 4], [1.08, 8], [0.72, 11.4], [0.19, 12.65], [0, 13.54],
  [0.12, 14.31], [0.54, 15.12], [1.32, 15.75], [2.48, 16.14], [3.75, 16.3],
  [5.2, 16.35], [9, 16.36], [39, 16.36], [48.8, 16.35], [51.1, 16.28],
  [53.3, 16.04], [55.4, 15.50], [57.45, 14.55], [59.4, 13.12], [61.3, 11.25],
  [63.25, 9.48], [64.5, 8.83], [66.05, 8.65], [67.45, 8.64], [68.0, 8.74],
  [68.4, 9.15], [68.86, 9.69], [69.43, 9.94], [70.17, 9.9], [70.67, 9.48],
  [71.13, 8.9], [71.7, 8.75], [72.4, 8.76], [72.72, 8.58], [72.85, 8.02],
  [72.85, 7.56], [72.62, 7.21],
];

const cavity: readonly Point[] = [
  [3.96, 0], [3.90, 5.8], [3.75, 9.5], [3.62, 11.9], [3.73, 13.0],
  [4.28, 13.87], [5.25, 14.35], [6.6, 14.65], [8.5, 14.82], [44, 14.82],
  [48.8, 14.80], [51.12, 14.71], [53.24, 14.4], [55.47, 13.66],
  [58, 12.3], [60.2, 10.26], [62.1, 8.46], [63.6, 7.35], [65.0, 7.11],
  [66.8, 6.98], [71.1, 7.01], [72.23, 7.09], [72.62, 7.21],
];

const collar: readonly Point[] = [
  [71.73, 0], [71.72, 8.8], [71.77, 9.9], [71.97, 10.62], [72.24, 10.93],
  [72.65, 11.05], [73.62, 11.04], [74.02, 10.91], [74.44, 10.72],
  [76.1, 10.72], [80.9, 10.68], [82.18, 10.65], [82.80, 10.50], [83.27, 10.14],
  [83.57, 9.53], [83.77, 8.74], [84.02, 7.88], [84.13, 6.65], [84.19, 0],
];

const bulb: readonly Point[] = [
  [83.55, 0], [83.55, 5.9], [83.76, 6.45], [84.12, 6.57], [84.7, 6.31],
  [85.63, 5.99], [87.25, 5.76], [90.29, 5.72], [93.13, 5.71], [94.64, 5.60],
  [96.0, 5.17], [97.18, 4.55], [98.25, 3.61], [99.17, 2.31], [99.72, 1.05], [99.85, 0],
];

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const saturate = (x: number) => Math.max(0, Math.min(1, x));

function slope(a: number, b: number) {
  return a * b > 0 ? 2 * a * b / (a + b) : 0;
}

function profile(points: readonly Point[], spacing = 0.75): Point[] {
  const result: Point[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    const before = points[i - 1] ?? a;
    const after = points[i + 2] ?? b;
    const count = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / spacing));
    for (let j = 0; j < count; j++) {
      const t = j / count;
      const c = t * t * (3 - 2 * t);
      const m0 = t * (1 - t) ** 2;
      const m1 = (t - 1) * t * t;
      const dimension = (d: 0 | 1) => mix(a[d], b[d], c)
        + slope(a[d] - before[d], b[d] - a[d]) * m0
        + slope(b[d] - a[d], after[d] - b[d]) * m1;
      result.push([dimension(0), dimension(1)]);
    }
  }
  const last = points.at(-1);
  if (last) result.push(last);
  return result;
}

function innerVolume(points: readonly Point[], fill: number) {
  let cubicMillimeters = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b || fill <= a[0]) continue;
    const end = Math.min(fill, b[0]);
    if (end <= a[0]) continue;
    const r = mix(a[1], b[1], (end - a[0]) / (b[0] - a[0]));
    cubicMillimeters += Math.PI * (end - a[0]) / 3 * (a[1] ** 2 + a[1] * r + r ** 2);
  }
  return cubicMillimeters / 1000;
}

const inner = profile(cavity, 0.32);
const unscaledLiquidY = (() => {
  let low = 42;
  let high = 52;
  for (let i = 0; i < 30; i++) {
    const center = (low + high) / 2;
    if (heightScale * innerVolume(inner, center) > optical.fillMilliliters) high = center;
    else low = center;
  }
  return (low + high) / 2;
})();
export const liquidY = unscaledLiquidY * heightScale;

function innerAt(height: number): number {
  for (let i = 1; i < inner.length; i++) {
    const a = inner[i - 1];
    const b = inner[i];
    if (a && b && height >= a[0] && height <= b[0] && a[0] !== b[0]) {
      return mix(a[1], b[1], (height - a[0]) / (b[0] - a[0]));
    }
  }
  throw new Error("No inner wall at " + height);
}

function surface(points: readonly Point[], turns: number, ripple?: (theta: number, y: number) => number): LatheGeometry {
  const geometry = new LatheGeometry(points.map(([y, r]) => new Vector2(r / 1000, y / 1000)), turns);
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const uv = geometry.getAttribute("uv");
  const rows = points.length;
  for (let i = 0; i < position.count; i++) {
    const theta = i / rows;
    const u = (Math.floor(theta) / turns + 0.5) % 1;
    const y = position.getY(i) * 1000;
    if (ripple) {
      const angle = theta / turns * Math.PI * 2;
      const r = Math.hypot(position.getX(i), position.getZ(i)) + ripple(angle, y) / 1000;
      if (r > 0.00002) position.setXYZ(i, Math.sin(angle) * r, y / 1000, Math.cos(angle) * r);
    }
    // The offset is for the paper's cylindrical photograph; other surfaces only use v for faint detail.
    uv.setXY(i, u, 1 - uv.getY(i));
  }
  if (ripple) {
    geometry.computeVertexNormals();
    for (let row = 0; row < rows; row++) {
      const a = row;
      const b = turns * rows + row;
      const x = normal.getX(a) + normal.getX(b);
      const y = normal.getY(a) + normal.getY(b);
      const z = normal.getZ(a) + normal.getZ(b);
      const length = Math.hypot(x, y, z);
      if (length > 0) {
        normal.setXYZ(a, x / length, y / length, z / length);
        normal.setXYZ(b, x / length, y / length, z / length);
      }
    }
  }
  return geometry;
}

function paper(): BufferGeometry {
  // Move the mesh seam behind the wrap so the UV remains continuous through the front.
  const geometry = new LatheGeometry([new Vector2(0.016478, 0.00490), new Vector2(0.016478, 0.05045)], 320);
  geometry.rotateY(Math.PI);
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  return geometry;
}

export function bottleSurfaces(): readonly Surface[] {
  const edge = unscaledLiquidY + 0.32;
  const radius = innerAt(edge);
  const split: Point = [edge, radius];
  const wet = [...inner.filter(([height]) => height < edge), split].reverse();
  const dry = [split, ...inner.filter(([height]) => height > edge)].reverse();
  const meniscus = profile([
    [edge, radius], [unscaledLiquidY + 0.08, radius - 0.24], [unscaledLiquidY + 0.018, radius - 0.65],
    [unscaledLiquidY, radius - 1.22], [unscaledLiquidY, 0],
  ], 1.6);
  const rib = (theta: number, y: number) => {
    const taper = saturate((y - 73.75) / 0.62) * saturate((82.85 - y) / 0.82);
    return taper * 0.21 * (0.5 + 0.5 * Math.cos(96 * theta)) ** 0.84;
  };
  const seam = (theta: number, y: number) => {
    const gate = saturate((y - 1.6) / 5) * saturate((65.6 - y) / 5);
    const line = Math.exp(-640 * Math.sin(theta - 1.02) ** 2);
    return gate * (0.026 * line + 0.014 * Math.sin(theta * 7 + y * 0.12) + 0.011 * Math.sin(theta * 3 + y * 0.24));
  };
  const geometries = [
    surface(profile(exterior), 256, seam),
    surface(dry, 192),
    surface(wet, 192),
    surface(meniscus, 192),
    surface(profile(collar, 0.42), 768, rib),
    surface(profile(bulb, 0.48), 144),
    paper(),
    surface(profile([[71.53, 0], [71.53, 8.62], [71.60, 9.68], [71.81, 9.74], [71.90, 0]]), 144),
  ];
  return geometries.map((geometry, i) => {
    const name = finishes[i];
    if (!name) throw new Error("Surface has no optical finish");
    return { name, geometry: geometry.scale(1, heightScale, 1) };
  });
}

export function attribute(geometry: BufferGeometry, name: string): Float32Array<ArrayBuffer> {
  const source = geometry.getAttribute(name);
  if (!(source instanceof Float32BufferAttribute) && !(source.array instanceof Float32Array)) {
    throw new Error("Expected a float " + name + " attribute");
  }
  if (!(source.array instanceof Float32Array)) throw new Error("Expected float geometry");
  return new Float32Array(source.array);
}
