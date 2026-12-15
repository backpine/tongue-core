import { Fill, math, now, scene, Stage } from "@tongue-core/film";
import { inter, signal } from "../assets.ts";
export default scene({
  name: "main",
  duration: 240,
  render: () => {
    const f = now().frame;
    const label = { fontFamily: inter, fontWeight: 600, fontSize: 28, letterSpacing: 2, color: "#d7e5e5" };
    const shift = math.sin((6.283185 * f) / 240);
    return (
      <Stage>
        <Fill color="#093b3e" />
        <div style={{ ...label, position: "absolute", top: 73, left: 86 }}>IMAGE STUDY / 02</div>
        <div style={{ ...label, position: "absolute", top: 73, right: 86 }}>1920 × 1080</div>
        <div
          style={{ position: "absolute", top: 198, left: 80, width: 960, height: 540, borderRadius: 18, overflow: "hidden" }}
        >
          <video src={signal} style={{ width: 960, height: 540 }} />
        </div>
        <div
          style={{
            position: "absolute",
            top: 377,
            left: 80 + 480 - 90 + 301 * shift,
            width: 180,
            height: 180,
            border: "5px solid #12bd8a",
            borderRadius: 8,
          }}
        />
        <div
          style={{
            position: "absolute",
            top: 198,
            right: 80,
            width: 540,
            height: 540,
            borderRadius: 270,
            overflow: "hidden",
          }}
        >
          <video
            src={signal}
            style={{ position: "absolute", left: 270 - 1440 - 903 * shift, top: 270 - 810, width: 2880, height: 1620 }}
          />
        </div>
        <div style={{ ...label, position: "absolute", top: 786, left: 83 }}>960 × 540 / IMPORT</div>
        <div style={{ ...label, position: "absolute", top: 786, left: 1452 }}>3× DETAIL</div>
        <div style={{ position: "absolute", top: 865, left: 82, width: 1756, height: 2, background: "#548483" }} />
        <div
          style={{ ...label, position: "absolute", top: 910, left: 80, letterSpacing: -3, fontSize: 70, color: "#bdffcb" }}
        >
          Half size
        </div>
        <div style={{ ...label, position: "absolute", top: 947, right: 84 }}>BICUBIC RESAMPLING</div>
      </Stage>
    );
  },
});
