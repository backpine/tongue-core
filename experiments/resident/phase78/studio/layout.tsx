import { math, now, scene, Stage, type Child, type Style } from "@tongue-core/film";
import { face, sources, id, length, category } from "./assets.ts";
const tau = 6.283185307179586,
  { sin, cos } = math;
const ink = "#151722",
  snow = "#f6f5e9",
  blue = "#3756ff",
  lemon = "#f3ff66",
  red = "#fb513b",
  pink = "#fcaac6",
  mint = "#72f1bd";
const hue = [red, "#ffab49", lemon, mint, "#65bdff", "#927aff", pink];
const several = (count: number, callback: (i: number) => void) => {
  for (let i = 0; i < count; i++) callback(i);
};
const unit = (v: number) => math.clamp(v, 0, 1);
const two = (n: number) => String(n).padStart(2, "0");
export function paint(mode: string, f: number) {
  const layers: Child[] = [];
  const u = f / length,
    t = u * tau,
    b = Math.floor(f / 15),
    pulse = (1 - (f % 15) / 15) ** 3,
    phase = f / 30;
  function box(x: number, y: number, w: number, h: number, c: string, style: Style = {}) {
    layers.push(
      <div style={{ position: "absolute", left: x, top: y, width: w, height: h, background: c, ...style }} />,
    );
  }
  function disc(x: number, y: number, r: number, c: string, style: Style = {}) {
    box(x - r, y - r, 2 * r, 2 * r, c, { borderRadius: r, ...style });
  }
  function ring(x: number, y: number, r: number, c: string, z = 3, style: Style = {}) {
    disc(x, y, r, "transparent", { border: z + "px solid " + c, ...style });
  }
  function stroke(x: number, y: number, w: number, h: number, c: string, angle: number, style: Style = {}) {
    box(x, y - h / 2, w, h, c, { rotate: angle, transformOrigin: [0, 0.5], ...style });
  }
  function title(s: string, x: number, y: number, size: number, c: string, style: Style = {}) {
    layers.push(
      <div
        style={{
          position: "absolute",
          left: x,
          top: y,
          fontFamily: face,
          fontWeight: 720,
          fontSize: size,
          letterSpacing: -0.053 * size,
          whiteSpace: "nowrap",
          color: c,
          ...style,
        }}
      >
        {s}
      </div>,
    );
  }
  function label(s: string, x: number, y: number, c: string, style: Style = {}) {
    title(s, x, y, 25, c, { letterSpacing: 3, fontWeight: 610, ...style });
  }
  function movie(key: string, x: number, y: number, w: number, h: number, style: Style = {}) {
    const src = sources[key];
    if (!src) throw Error(key);
    layers.push(
      <video
        src={src}
        style={{ position: "absolute", left: x, top: y, width: w, height: h, objectFit: "cover", ...style }}
      />,
    );
  }
  function bg(c: string) {
    box(0, 0, 1920, 1080, c);
  }
  function grid(c: string, step = 80, opacity = 0.22) {
    several(Math.ceil(1920 / step), (i) => box(i * step, 0, 1, 1080, c, { opacity }));
    several(Math.ceil(1080 / step), (i) => box(0, i * step, 1920, 1, c, { opacity }));
  }
  function stamp(a: string, z: string, c: string) {
    label(a, 76, 62, c);
    label(z, 0, 62, c, { left: undefined, right: 76 });
    box(76, 117, 1768, 2, c, { opacity: 0.55 });
  }
  function center(s: string, y: number, size: number, c: string, style: Style = {}) {
    title(s, 0, y, size, c, { width: 1920, textAlign: "center", ...style });
  }
  // SCENE
  return <Stage>{layers}</Stage>;
}
export default scene({ name: "main", duration: length, render: () => paint(id, now().frame) });
