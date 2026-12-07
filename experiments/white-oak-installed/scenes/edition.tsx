import { now, scene, Stage, t } from "@tongue-core/film";
import { type } from "../assets.ts";

export default scene({
  name: "edition",
  props: { setting: t.string(), line: t.string(), detail: t.string() },
  duration: 120,
  render: ({ setting, line, detail }) => {
    const rise = 14 * (1 - now().progress(0, 14, "settle"));
    return <Stage>
      <div style={{ position: "absolute", left: 0, top: 955, width: 1080, height: 395,
        background: "linear-gradient(180deg, rgba(20,15,10,0) 0%, rgba(20,15,10,0.82) 100%)" }} />
      <div style={{ position: "absolute", left: 52, top: 1090 + rise, color: "#fff9ed",
        fontFamily: type, whiteSpace: "nowrap" }}>
        <div style={{ fontSize: 23, fontWeight: 700, letterSpacing: 3.8 }}>{setting}</div>
        <div style={{ fontSize: 83, fontWeight: 850, letterSpacing: -2.4 }}>{line}</div>
        <div style={{ fontSize: 28, fontWeight: 500 }}>{detail}</div>
      </div>
    </Stage>;
  },
});
