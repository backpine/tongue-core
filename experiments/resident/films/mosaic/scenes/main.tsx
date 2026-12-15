import { Fill, now, scene, Stage, type Style } from "@tongue-core/film";
import { inter, orbit, signal } from "../assets.ts";
import { camera } from "../lib/cut.ts";
export default scene({
  name: "main",
  duration: 240,
  render: () => {
    const f = now().frame;
    const label = { fontFamily: inter, fontWeight: 600, fontSize: 27, color: "#fff", letterSpacing: 3 };
    const card: Style = { borderRadius: 25, overflow: "hidden" };
    const focus = now().progress(34, 99, "glide") - now().progress(157, 230, "glide");
    return (
      <Stage>
        <Fill color="#171920" />
        <div style={{ position: "absolute", left: 74, top: 47, ...label, fontSize: 81, fontWeight: 600, letterSpacing: -4 }}>
          Mosaic
        </div>
        <div style={{ position: "absolute", right: 82, top: 82, ...label }}>04 / 04</div>
        <div style={{ position: "absolute", left: 80, top: 197, width: 1152, height: 648, ...card }}>
          <video
            src={camera}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: 1152,
              height: 648,
              scale: 1 + focus * 0.23,
              x: -45 * focus,
              y: -48 * focus,
            }}
          />
        </div>
        <div style={{ position: "absolute", left: 1264, top: 197, width: 576, height: 324, ...card }}>
          <video src={orbit} style={{ width: 576, height: 324 }} />
        </div>
        <div style={{ position: "absolute", left: 1264, top: 545, width: 576, height: 324, ...card }}>
          <video src={signal} style={{ width: 576, height: 324 }} />
        </div>
        <div style={{ position: "absolute", left: 80, top: 913, width: 1760, height: 4, background: "#434650" }} />
        <div
          style={{
            position: "absolute",
            left: 80,
            top: 913,
            width: (1760 * (f + 1)) / 240,
            height: 4,
            background: "#d6ff66",
          }}
        />
        <div style={{ position: "absolute", left: 80, top: 961, ...label, color: "#d6ff66" }}>THREE CHANNELS</div>
        <div style={{ position: "absolute", right: 80, top: 961, ...label }}>00:0{Math.floor(f / 30)} / 00:08</div>
      </Stage>
    );
  },
});
