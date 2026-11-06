import { Fill, math, now, scene, Stage } from "@tongue-core/film";
import { lookKit } from "../kit/look.ts";
import { SCENE } from "../lib/timing.ts";

// Boxes: a wrapping flex row whose cards change width (so the layout reflows every frame), a grid,
// borders, radii, outer and inset shadows, linear and radial gradients, clipping, opacity, z-order.

const CARDS = 9;

export default scene({
  name: "layout",
  kit: lookKit,
  duration: SCENE,
  render: (_, kit) => {
    const f = now().frame;
    return (
      <Stage>
        <Fill color="#141833" />
        <div style={{ position: "absolute", inset: 0, padding: 80, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 48, background: "linear-gradient(135deg, #141833 0%, #1f2a5a 100%)" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 18, alignItems: "flex-start" }}>
            {Array.from({ length: CARDS }, (_, i) => (
              <div
                style={{
                  width: 150 + 70 * (0.5 + 0.5 * math.sin(f / 20 + i)),
                  height: 140,
                  borderRadius: 12 + 3 * i,
                  background: i % 2 === 0 ? kit.colors.accent : `linear-gradient(180deg, ${kit.colors.warm} 0%, #ff5e7e 100%)`,
                  border: "3px solid rgba(255,255,255,0.35)",
                  boxShadow: i % 3 === 0 ? "inset 0 0 0 6px rgba(0,0,0,0.25), 0 12px 30px rgba(0,0,0,0.45)" : "0 20px 40px rgba(0,0,0,0.5)",
                  opacity: 0.55 + 0.45 * (i / CARDS),
                }}
              />
            ))}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16 }}>
            {Array.from({ length: 9 }, (_, i) => (
              <div style={{ height: 200, borderRadius: 24, overflow: "hidden", position: "relative", borderTop: `6px solid ${kit.colors.warm}`, background: "#0b0e20" }}>
                <div
                  style={{
                    position: "absolute",
                    width: 260,
                    height: 260,
                    left: -60 + 60 * math.sin(f / 25 + i),
                    top: -40 + 40 * math.cos(f / 30 + i),
                    borderRadius: 260,
                    background: `radial-gradient(circle, ${i % 2 === 0 ? kit.colors.accent : kit.colors.warm} 0%, transparent 70%)`,
                    zIndex: i % 2,
                  }}
                />
              </div>
            ))}
          </div>
        </div>
      </Stage>
    );
  },
});
