import { bezier, Camera, Fill, math, now, scene, Shot, Show, springAt, Stage } from "@tongue-core/film";
import { lookKit } from "../kit/look.ts";
import { SCENE } from "../lib/timing.ts";

// Movement: a camera framing one card after another, every transform (move, scale, rotate, turn,
// tilt, perspective, origin), a spring and a bezier curve, enter and exit presets, and an image
// drawn onto a four-sided shape with `corners`.

const swing = bezier(0.65, 0, 0.35, 1);

export default scene({
  name: "motion",
  kit: lookKit,
  duration: SCENE,
  render: (_, kit) => {
    const f = now().frame;
    const bounce = springAt({ stiffness: 180, damping: 12 }, f / 30);
    const k = swing(math.clamp(f / SCENE, 0, 1));
    const card = { width: 300, height: 200, borderRadius: 20, background: kit.colors.accent, boxShadow: "0 24px 50px rgba(0,0,0,0.5)" };
    const [, cutout] = kit.photos;
    return (
      <Stage>
        <Fill color="#0f1330" />
        <Camera ease="glide" drift={0.012}>
          <Shot at={0} fit="#board" pad={40} />
          <Shot at={50} fit="#spin" pad={120} frames={30} />
          <Shot at={100} fit="#board" pad={40} frames={30} />
        </Camera>
        <div id="board" style={{ position: "absolute", left: 100, top: 90, width: 1720, height: 900, display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 60, perspective: 900, perspectiveOrigin: [0.5, 0.3] }}>
          <div style={{ ...card, x: 200 * k, y: -60 * bounce }} />
          <div id="spin" style={{ ...card, background: kit.colors.warm, rotate: 360 * k, scale: 0.6 + 0.6 * bounce, transformOrigin: [0, 0] }} />
          <div style={{ ...card, turn: 70 * math.sin(f / 18) }} />
          <div style={{ ...card, tilt: 55 * math.cos(f / 22), background: "#ff5e7e" }} />
          <Show from={20} until={120} enter="pop" exit="recede">
            <div style={{ ...card, background: kit.colors.paper }} />
          </Show>
          <Show from={45} enter="iris" exit="drop" until={130}>
            <div style={{ ...card, background: "linear-gradient(90deg, #4f7cff 0%, #9b5cff 100%)" }} />
          </Show>
        </div>
        {cutout ? (
          <img
            src={cutout}
            corners={[[1380 + 40 * math.sin(f / 20), 700], [1820, 740], [1790, 1040], [1350, 1000 + 30 * math.cos(f / 15)]]}
            style={{ width: 400, height: 400 }}
          />
        ) : null}
      </Stage>
    );
  },
});
