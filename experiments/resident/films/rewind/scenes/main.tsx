import { now, scene, Stage } from "@tongue-core/film";
import { inter } from "../assets.ts";
export default scene({
  name: "main",
  duration: 240,
  render: () => {
    const f = now().frame;
    const label = { fontFamily: inter, fontWeight: 600, fontSize: 28, letterSpacing: 2, color: "#d6ff66" };
    return (
      <Stage>
        <div
          style={{
            position: "absolute",
            left: 57,
            top: 48,
            width: 525,
            height: 83,
            borderRadius: 16,
            background: "#0a0e42",
            display: "flex",
            alignItems: "center",
            paddingLeft: 27,
            gap: 16,
          }}
        >
          <div style={{ ...label }}>REWIND</div>
          <div style={{ width: 2, height: 31, background: "#697790" }} />
          <div style={{ ...label, color: "#eef6ff" }}>FRAME {String(Math.min(239, 240 - f)).padStart(3, "0")}</div>
        </div>
      </Stage>
    );
  },
});
