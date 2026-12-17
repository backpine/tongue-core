import { Fill, math, now, scene, Stage } from "@tongue-core/film";
import { inter } from "../assets.ts";
const lime = "#d6ff66";
const rings = Array.from({ length: 14 }, (_, i) => i);
export default scene({
  name: "main",
  duration: 240,
  render: () => {
    const f = now().frame,
      a = (f * 6.2831853) / 240;
    const cx = 1256 + 36 * math.sin(a),
      cy = 532;
    const label = { fontFamily: inter, fontWeight: 600, fontSize: 27, color: "#eff2ff", letterSpacing: 3 };
    return (
      <Stage>
        <Fill color="#101754" />
        <div
          style={{
            position: "absolute",
            width: 1920,
            height: 1080,
            background: "radial-gradient(circle at 68% 55%, #4344ff 0%, #1929be 39%, #090e46 80%)",
          }}
        />
        <div style={{ position: "absolute", top: 68, left: 82, ...label }}>MOTION STUDY</div>
        <div style={{ position: "absolute", top: 68, right: 82, ...label, color: lime }}>01 / 04</div>
        <div
          style={{ position: "absolute", top: 358, left: 68, ...label, fontWeight: 700, fontSize: 214, letterSpacing: -12 }}
        >
          Orbit
        </div>
        <div style={{ position: "absolute", top: 628, left: 86, ...label, fontWeight: 400, letterSpacing: 0, fontSize: 39 }}>
          One revolution
        </div>
        {rings.map((i) => {
          const size = 854 + i * 8,
            r = (360 * f) / 240 + i * 7;
          return (
            <div
              style={{
                position: "absolute",
                left: cx - size / 2,
                top: cy - size / 2,
                width: size,
                height: size,
                borderRadius: size / 2,
                border: "4px solid " + (i === 13 ? lime : "#bcd6ff"),
                opacity: 0.32 + 0.052 * i,
                rotate: r,
                turn: 62 + 15 * math.sin(a + i * 0.22),
                perspective: 2800,
              }}
            />
          );
        })}
        <div
          style={{
            position: "absolute",
            left: cx - 153,
            top: cy - 153,
            width: 306,
            height: 306,
            borderRadius: 153,
            background: "radial-gradient(circle at 32% 23%, #ffffff 0%, #caf2ff 18%, #879dfe 46%, #2928ae 74%, #5555f6 94%)",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: cx + 474 * math.cos(a) - 43,
            top: cy + 474 * math.sin(a) - 43,
            width: 86,
            height: 86,
            borderRadius: 43,
            background: lime,
          }}
        />
        <div style={{ position: "absolute", left: 84, top: 946, width: 508, height: 4, background: "#4b5b92" }} />
        <div
          style={{ position: "absolute", left: 84, top: 946, width: (508 * (f + 1)) / 240, height: 4, background: lime }}
        />
        <div style={{ position: "absolute", left: 84, top: 972, ...label }}> {Math.floor(f * 1.5)}°</div>
      </Stage>
    );
  },
});
