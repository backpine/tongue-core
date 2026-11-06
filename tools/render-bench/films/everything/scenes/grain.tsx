import { math, now, scene, Stage, t } from "@tongue-core/film";

// A full-frame grain over the whole film: soft light drifting, blended onto everything under it
// (the clip that plays it sets the blend), so every frame composites one more full layer.

export default scene({
  name: "grain",
  props: { frames: t.number({ min: 1, integer: true }) },
  duration: ({ frames }) => frames,
  render: () => {
    const f = now().frame;
    return (
      <Stage>
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: `radial-gradient(circle at ${50 + 30 * math.sin(f / 90)}% ${50 + 20 * math.cos(f / 70)}%, rgba(255,255,255,0.5) 0%, transparent 60%)`,
          }}
        />
      </Stage>
    );
  },
});
