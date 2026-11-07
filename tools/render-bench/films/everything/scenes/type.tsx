import { Fill, math, now, scene, Show, Stage, Typing } from "@tongue-core/film";
import { lookKit } from "../kit/look.ts";
import { SCENE } from "../lib/timing.ts";

// Text: a headline typed with key sounds and a caret, a variable font's axes moving, weights,
// italics, text shadow, letter spacing, an ellipsis, alignment and inline runs.

export default scene({
  name: "type",
  kit: lookKit,
  duration: SCENE,
  render: (_, kit) => {
    const f = now().frame;
    const soft = now().progress(20, 120, "glide");
    const line = { fontFamily: kit.fonts.body, fontSize: 40, color: kit.colors.paper };
    return (
      <Stage>
        <Fill color={kit.colors.deep} />
        <div style={{ position: "absolute", inset: 0, padding: 110, display: "flex", flexDirection: "column", gap: 26 }}>
          <Typing at={4} cps={22} keys caret style={{ fontFamily: kit.fonts.display, fontSize: 104, color: kit.colors.paper, letterSpacing: -2, fontAxes: { SOFT: 100 * soft, WONK: 1 } }}>
            Every feature, every frame.
          </Typing>
          <Show from={40} enter="rise" stagger={5}>
            <div style={{ ...line, fontWeight: 200 + Math.round(600 * soft) }}>A variable weight, from thin to heavy</div>
            <div style={{ ...line, fontFamily: kit.fonts.display, fontStyle: "italic", fontSize: 48 }}>Italic, in the display face</div>
            <div style={{ ...line, fontSize: 56, fontWeight: 800, textShadow: "0 8px 30px rgba(0,0,0,0.7), 0 0 2px #4f7cff" }}>A heavy line with a shadow</div>
            <div style={{ ...line, width: 900, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", letterSpacing: 4 + 2 * math.sin(f / 12) }}>
              A line far too long for its box ends with an ellipsis instead of running on and on and on
            </div>
            <div style={{ ...line, fontFamily: kit.fonts.display, textAlign: "center", lineHeight: 1.3, width: 1100 }}>
              Centered, with <strong>strong</strong>, <em>emphasis</em> and <span style={{ color: kit.colors.warm }}>a coloured span</span>.
            </div>
          </Show>
        </div>
      </Stage>
    );
  },
});
