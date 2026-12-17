import { Fill, math, now, scene, Stage } from "@tongue-core/film";
import { inter, overlay } from "../assets.ts";

export default scene({
  name: "main",
  duration: 180,
  render: () => {
    const f = now().frame;
    const edge = 960 + 324 * math.sin((f * 6.283185) / 180);
    const label = { fontFamily: inter, fontSize: 27, fontWeight: 600, letterSpacing: 3, color: "#e5f6ff" };
    return (
      <Stage>
        <Fill color="#10152a" />
        <div style={{ position: "absolute", left: edge, width: 1920 - edge, height: 1080, background: "#f7f1e8" }} />
        {Array.from({ length: 23 }, (_, i) => (
          <div
            style={{
              position: "absolute",
              left: 80 + i * 80,
              top: 150,
              width: 1,
              height: 780,
              background: "#93a1bd",
              opacity: 0.24,
            }}
          />
        ))}
        {Array.from({ length: 11 }, (_, i) => (
          <div
            style={{
              position: "absolute",
              top: 150 + i * 78,
              left: 80,
              height: 1,
              width: 1760,
              background: "#93a1bd",
              opacity: 0.24,
            }}
          />
        ))}
        <video src={overlay} style={{ position: "absolute", width: 1080, height: 1080, left: 420, top: 0 }} />
        <div style={{ ...label, position: "absolute", left: 80, top: 64 }}>ALPHA STUDY / 01</div>
        <div style={{ ...label, position: "absolute", right: 80, top: 64, color: "#191c33" }}>VP9 + ALPHA</div>
        <div style={{ ...label, position: "absolute", left: 80, top: 960, fontSize: 65, letterSpacing: -3 }}>Iris</div>
        <div style={{ ...label, position: "absolute", right: 80, top: 987, color: "#191c33" }}>
          FRAME {String(f + 1).padStart(3, "0")}
        </div>
      </Stage>
    );
  },
});
