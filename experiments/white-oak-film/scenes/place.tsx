import { now, scene, Stage, t } from "@tongue-core/film";
import { type } from "../assets.ts";

export default scene({
  name: "place",
  props: { city: t.string(), size: t.number() },
  duration: 120,
  render: ({ city, size }) => (
    <Stage>
      <div style={{ position: "absolute", top: 24 - now().progress(0, 24, "settle") * 14,
        left: 0, width: 1080, textAlign: "center", whiteSpace: "nowrap", color: "#fff0d6",
        fontFamily: type, fontSize: size, fontWeight: 900, letterSpacing: -12 }}>
        {city}
      </div>
    </Stage>
  ),
});
