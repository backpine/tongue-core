import { now, scene, Stage } from "@tongue-core/film";
import { face } from "../assets.ts";

export default scene({
  name: "press",
  props: {},
  duration: 108,
  render: () => {
    const time = now();
    const squeeze = time.progress(11, 40, "glide") - time.progress(60, 95, "glide");
    return (
      <Stage style={{ background: "#e7ff55" }}>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: face,
            fontAxes: { wght: 160 + 740 * squeeze, wdth: 122 - 55 * squeeze },
            fontSize: 295,
            lineHeight: 1,
            color: "#18322a",
            letterSpacing: -10,
          }}
        >
          PUSH
        </div>
        {[0, 1].map((side) => (
          <div
            style={{
              position: "absolute",
              top: 365,
              left: side === 0 ? -99 + 161 * squeeze : 1024 - 161 * squeeze,
              width: 155,
              height: 348,
              borderRadius: 30,
              background: "#18322a",
            }}
          />
        ))}
      </Stage>
    );
  },
});
