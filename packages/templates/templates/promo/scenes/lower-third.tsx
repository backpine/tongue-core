import { enter, exit, now, scene, Show, Stage, t } from "@tongue-core/film";
import { brand } from "../kit/brand.ts";
import { Kicker } from "../kit/ui.tsx";

// A lower third over footage. No background: what plays underneath shows through. A bar grows,
// the label and title slide in after it, and everything leaves before the clip ends.

const LENGTH = 90;
const slideIn = enter({ from: { x: -36, opacity: 0 }, frames: 16, ease: "settle" });
const slideOut = exit({ to: { x: -24, opacity: 0 }, frames: 10, ease: "in" });

export default scene({
  name: "lower-third",
  kit: brand,
  props: {
    label: t.string({ maxLength: 24 }),
    title: t.string({ maxLength: 40 }),
  },
  duration: LENGTH,
  render: ({ label, title }, kit) => {
    const grow = now().progress(0, 14, "settle");
    const shrink = now().progress(LENGTH - 12, LENGTH, "in");
    return (
      <Stage>
        <div style={{ position: "absolute", left: 120, bottom: 130, display: "flex", alignItems: "stretch", gap: 28 }}>
          <div style={{ width: 8, height: 150 * grow * (1 - shrink), alignSelf: "flex-end", borderRadius: 4, background: kit.colors.accent }} />
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "flex-end", gap: 10 }}>
            <Show from={8} until={LENGTH - 14} enter={slideIn} exit={slideOut}>
              <Kicker text={label} font={kit.fonts.body} color={kit.colors.accent} size={24} />
            </Show>
            <Show from={12} until={LENGTH - 12} enter={slideIn} exit={slideOut}>
              <div style={{ fontFamily: kit.fonts.display, fontSize: 64, fontWeight: 600, color: kit.colors.ink, whiteSpace: "nowrap" }}>{title}</div>
            </Show>
          </div>
        </div>
      </Stage>
    );
  },
});
