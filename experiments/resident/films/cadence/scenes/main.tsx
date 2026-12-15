import { now, scene, Stage } from "@tongue-core/film";
import { inter } from "../assets.ts";
export default scene({
  name: "main",
  duration: 180,
  render: () => {
    const label = { fontFamily: inter, fontSize: 30, letterSpacing: 3, fontWeight: 600, color: "#181c1c" };
    return (
      <Stage>
        <div style={{ ...label, position: "absolute", left: 86, top: 798 }}>OUTPUT TICK</div>
        <div style={{ ...label, position: "absolute", right: 1244, top: 794, fontSize: 37 }}>
          {String(now().frame).padStart(3, "0")}
        </div>
      </Stage>
    );
  },
});
