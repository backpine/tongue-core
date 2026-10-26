import { Center, Fill, scene, Show, Stage, t } from "@tongue-core/film";
import { inter } from "../assets.ts";

// The last word: one line that pops in and holds.

export default scene({
  name: "outro",
  props: { line: t.string({ maxLength: 60 }) },
  duration: 60,
  keys: ["headline"],
  render: ({ line }) => (
    <Stage>
      <Fill color="#ff7a45" />
      <Center>
        <Show from={6} enter="pop">
          <div morph="headline" style={{ fontFamily: inter, fontSize: 96, fontWeight: 700, letterSpacing: -2, color: "#0f1115" }}>{line}</div>
        </Show>
      </Center>
    </Stage>
  ),
});
