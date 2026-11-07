import { bezier, Fill, math, now, scene, Stage } from "@tongue-core/film";
import { camera, screen } from "../assets.ts";
import { lookKit } from "../kit/look.ts";
import { WALKTHROUGH } from "../lib/timing.ts";

// The workload that made real renders slow: a 3024 × 1964 screen recording and a camera, as
// `<video>` elements inside a scene, in rounded cards with large soft shadows, the screen gliding
// and zooming to points of interest, over a backdrop of four big blurred lights under a hue shift.
// Shaped like the product walkthrough in todo/product-walkthrough-render-performance-handoff.md.

const SCREEN_ASPECT = 3024 / 1964;
const glide = bezier(0.4, 0, 0.2, 1);
/** Where the screen's picture is pointed, and how far it zooms, by second. */
const FOCUS = [
  { at: 0, x: 0.5, y: 0.5, zoom: 1 },
  { at: 4, x: 0.62, y: 0.36, zoom: 1.6 },
  { at: 9, x: 0.2, y: 0.7, zoom: 2.1 },
  { at: 14, x: 0.5, y: 0.5, zoom: 1 },
];
const LIGHTS = [
  { left: -500, top: -420, size: 1500, color: "#3b4fd8" },
  { left: 1000, top: -300, size: 1300, color: "#7a3fd8" },
  { left: 300, top: 500, size: 1400, color: "#1f8fd0" },
  { left: 1200, top: 600, size: 1200, color: "#c43fa8" },
];

const focusAt = (time: number) => {
  let focus = FOCUS[0] ?? { at: 0, x: 0.5, y: 0.5, zoom: 1 };
  for (const moment of FOCUS) {
    if (moment.at > time) break;
    const k = glide(math.clamp((time - moment.at) / 1.1, 0, 1));
    focus = { at: moment.at, x: math.lerp(focus.x, moment.x, k), y: math.lerp(focus.y, moment.y, k), zoom: math.lerp(focus.zoom, moment.zoom, k) };
  }
  return focus;
};

export default scene({
  name: "walkthrough",
  kit: lookKit,
  duration: WALKTHROUGH,
  render: (_, kit) => {
    const f = now().frame;
    const time = f / 30;
    const focus = focusAt(time);
    const width = 1600;
    const height = width / SCREEN_ASPECT;
    const tx = math.clamp((0.5 - focus.x) * width, -(1 - focus.x) * width * (focus.zoom - 1), focus.x * width * (focus.zoom - 1));
    const ty = math.clamp((0.5 - focus.y) * height, -(1 - focus.y) * height * (focus.zoom - 1), focus.y * height * (focus.zoom - 1));
    const side = glide(math.clamp((time - 8.5) / 0.8, 0, 1)) - glide(math.clamp((time - 13.5) / 0.8, 0, 1));
    return (
      <Stage>
        <Fill color={kit.colors.deep} />
        <div style={{ position: "absolute", inset: 0, hueRotate: f * 0.12, opacity: 0.85 }}>
          {LIGHTS.map((light, i) => (
            <div
              style={{
                position: "absolute",
                left: light.left + 220 * math.sin(f * 0.009 + i * 1.9),
                top: light.top + 150 * math.cos(f * 0.007 + i * 0.8),
                width: light.size,
                height: light.size,
                borderRadius: light.size,
                background: `radial-gradient(circle, ${light.color} 0%, transparent 62%)`,
                blur: 40,
                opacity: 0.7,
              }}
            />
          ))}
        </div>
        <div style={{ position: "absolute", left: 160, top: 44, width, height, borderRadius: 26, overflow: "hidden", boxShadow: "0 40px 90px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.08)", background: "#101218" }}>
          <video src={screen} style={{ position: "absolute", left: 0, top: 0, width, height, scale: focus.zoom, transformOrigin: [focus.x, focus.y], x: tx, y: ty }} />
        </div>
        <div style={{ position: "absolute", left: math.lerp(1472, 40, side), top: 816, width: 408, height: 230, borderRadius: 22, overflow: "hidden", boxShadow: "0 30px 70px rgba(0,0,0,0.5)", background: "#000" }}>
          <video src={camera} style={{ position: "absolute", left: 0, top: 0, width: 408, height: 230 }} />
        </div>
      </Stage>
    );
  },
});
