import { Mask, now, scene, Stage } from "@tongue-core/film";
import { face, travelCoast } from "../assets.ts";

export default scene({
  name: "tide",
  props: {},
  duration: 108,
  render: () => {
    const time = now();
    const swell = time.progress(14, 54, "glide") - time.progress(64, 103, "glide");
    const letters = (
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          scale: 1 + 3 * swell,
          fontFamily: face,
          fontSize: 456,
          letterSpacing: -10,
          lineHeight: 1,
          color: "#fff",
        }}
      >
        TIDE
      </div>
    );
    return (
      <Stage style={{ background: "#e4e0cf" }}>
        <Mask by={letters}>
          <video src={travelCoast} in={1} style={{ width: 1080, height: 1080, objectFit: "cover" }} />
        </Mask>
      </Stage>
    );
  },
});
