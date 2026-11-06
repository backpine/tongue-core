import { Fill, scene, Say, Stage, t } from "@tongue-core/film";
import { lookKit } from "../kit/look.ts";
import { NARRATION_TAIL } from "../lib/timing.ts";

// Narration: the line, each word shown as the voice speaks it; the scene as long as the voice.

export default scene({
  name: "narration",
  kit: lookKit,
  props: { voice: t.voice() },
  duration: ({ voice }) => voice.frames + NARRATION_TAIL,
  render: ({ voice }, kit) => (
    <Stage>
      <Fill color={kit.colors.deep} />
      <div style={{ position: "absolute", left: 160, top: 380, width: 1600, display: "flex", flexWrap: "wrap", gap: 18 }}>
        <Say voice={voice} enter="rise" style={{ fontFamily: kit.fonts.display, fontSize: 92, color: kit.colors.paper }}>
          Every feature, every frame, rendered the same everywhere, and measured.
        </Say>
      </div>
    </Stage>
  ),
});
