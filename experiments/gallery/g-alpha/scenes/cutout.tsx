import { now, scene, Stage } from "@tongue-core/film";
import { cabinetOak } from "../assets.ts";

const colors = ["#f0cfa6", "#bd5747", "#9ab1ad", "#f0cfa6"];
export default scene({
  name: "cutout",
  props: {},
  duration: 108,
  render: () => {
    const time = now();
    const shift =
      time.progress(7, 34, "glide") + time.progress(40, 70, "glide") + time.progress(76, 105, "glide");
    return (
      <Stage style={{ background: colors[0] }}>
        {colors.map((color, i) => (
          <div
            style={{
              position: "absolute",
              left: 1080 * (i - shift),
              top: 0,
              width: 1082,
              height: 1080,
              background: color,
            }}
          />
        ))}
        <div
          style={{
            position: "absolute",
            left: 330,
            top: 915,
            width: 420,
            height: 32,
            borderRadius: 260,
            background: "#59432e",
            opacity: 0.22,
            blur: 15,
          }}
        />
        <video
          src={cabinetOak}
          in={3.25}
          style={{ position: "absolute", left: 170, top: 30, width: 740, height: 1110 }}
        />
      </Stage>
    );
  },
});
