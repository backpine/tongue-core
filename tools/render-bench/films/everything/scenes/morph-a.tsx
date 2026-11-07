import { Fill, scene, Show, Stage } from "@tongue-core/film";
import { lookKit } from "../kit/look.ts";
import { MORPH_A } from "../lib/timing.ts";

// The first half of a morph: a title, a card and a dot, keyed so they travel into morph-b.

export default scene({
  name: "morph-a",
  kit: lookKit,
  duration: MORPH_A,
  keys: ["title", "card", "dot"],
  render: (_, kit) => (
    <Stage>
      <Fill color="#121634" />
      <div morph="title" style={{ position: "absolute", left: 120, top: 120, fontFamily: kit.fonts.display, fontSize: 120, color: kit.colors.paper }}>Morph</div>
      <div morph="card" style={{ position: "absolute", left: 120, top: 420, width: 600, height: 380, borderRadius: 30, background: kit.colors.accent, boxShadow: "0 30px 60px rgba(0,0,0,0.4)" }} />
      <div morph="dot" style={{ position: "absolute", left: 1500, top: 200, width: 120, height: 120, borderRadius: 60, background: kit.colors.warm }} />
      <Show from={10} enter="fade">
        <div style={{ position: "absolute", left: 900, top: 500, fontFamily: kit.fonts.body, fontSize: 36, color: kit.colors.paper }}>leaves with the others preset</div>
      </Show>
    </Stage>
  ),
});
