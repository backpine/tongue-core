import { Fill, scene, Stage } from "@tongue-core/film";
import { lookKit } from "../kit/look.ts";
import { MORPH_B } from "../lib/timing.ts";

// The second half of the morph: the same keys, somewhere else, another size, colour and radius.

export default scene({
  name: "morph-b",
  kit: lookKit,
  duration: MORPH_B,
  keys: ["title", "card", "dot"],
  render: (_, kit) => (
    <Stage>
      <Fill color="#1b1030" />
      <div morph="title" style={{ position: "absolute", left: 980, top: 760, fontFamily: kit.fonts.display, fontSize: 160, fontWeight: 800, color: kit.colors.warm }}>Morph</div>
      <div morph="card" style={{ position: "absolute", left: 1000, top: 120, width: 760, height: 520, borderRadius: 80, background: "#ff5e7e", boxShadow: "0 50px 90px rgba(0,0,0,0.55)" }} />
      <div morph="dot" style={{ position: "absolute", left: 200, top: 760, width: 220, height: 220, borderRadius: 30, background: kit.colors.accent }} />
    </Stage>
  ),
});
