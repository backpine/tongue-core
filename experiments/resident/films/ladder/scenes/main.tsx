import { Fill, math, now, scene, Stage } from "@tongue-core/film";
import { inter, overlay } from "../assets.ts";

export default scene({
  name: "main",
  duration: 180,
  render: () => {
    const f = now().frame;
    const label = { fontFamily: inter, fontSize: 27, fontWeight: 600, letterSpacing: 3, color: "#ccf2de" };
    return (
      <Stage>
        <Fill color="#073937" />
        <div style={{ ...label, position: "absolute", left: 80, top: 66 }}>ALPHA STUDY / 02</div>
        <div style={{ ...label, position: "absolute", right: 80, top: 66 }}>0 — 255</div>
        <div
          style={{
            ...label,
            position: "absolute",
            left: 80,
            top: 129,
            fontSize: 80,
            letterSpacing: -4,
            color: "#f1fff9",
          }}
        >
          Opacity ramp
        </div>
        <div style={{ ...label, position: "absolute", right: 80, top: 173 }}>CONTINUOUS + STEPPED</div>
        {Array.from({ length: 5 }, (_, i) => (
          <div
            style={{
              position: "absolute",
              left: 168 + 320 * i,
              top: 360,
              width: 304,
              height: 447,
              overflow: "hidden",
              borderRadius: 152,
              background: "#245a56",
            }}
          >
            <div
              style={{
                position: "absolute",
                left: 0,
                top: 180 + 160 * math.sin((6.283185 * f) / 180 + 0.63 * i),
                width: 304,
                height: 500,
                background: "#85bcab",
              }}
            />
          </div>
        ))}
        <video src={overlay} style={{ position: "absolute", left: 146, top: 250, width: 1628, height: 600 }} />
        {Array.from({ length: 5 }, (_, i) => (
          <div
            style={{
              ...label,
              position: "absolute",
              left: 168 + 320 * i,
              top: 870,
              width: 304,
              textAlign: "center",
              color: "#f4fff6",
              fontSize: 58,
              letterSpacing: -2,
            }}
          >
            {i * 25}%
          </div>
        ))}
      </Stage>
    );
  },
});
