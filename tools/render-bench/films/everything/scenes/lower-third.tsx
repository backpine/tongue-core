import { scene, Show, Stage, t } from "@tongue-core/film";
import { lookKit } from "../kit/look.ts";

// A caption over the footage, in and out.

export default scene({
  name: "lower-third",
  kit: lookKit,
  props: { text: t.string() },
  duration: 240,
  render: ({ text }, kit) => (
    <Stage>
      <Show from={0} until={225} enter="rise" exit="fade">
        <div style={{ position: "absolute", left: 80, bottom: 80, padding: 24, borderRadius: 16, background: "rgba(10,12,30,0.8)", color: kit.colors.paper, fontFamily: kit.fonts.body, fontSize: 40 }}>{text}</div>
      </Show>
    </Stage>
  ),
});
