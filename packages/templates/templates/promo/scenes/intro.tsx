import { Center, Fill, now, scene, Show, Stage, t } from "@tongue-core/film";
import { brand } from "../kit/brand.ts";
import { full, Kicker } from "../kit/ui.tsx";

// The title card: a kicker, the title, and a rule drawn between them.

export default scene({
  name: "intro",
  kit: brand,
  props: {
    kicker: t.string({ maxLength: 30 }),
    title: t.string({ maxLength: 36 }),
  },
  duration: 75,
  keys: ["title"],
  render: ({ kicker, title }, kit) => {
    const rule = now().progress(10, 40, "glide");
    return (
      <Stage>
        <Fill color={kit.colors.deep} />
        <div style={{ ...full, background: `radial-gradient(circle at 30% 20%, ${kit.colors.accent} 0%, rgba(0,0,0,0) 50%)`, opacity: 0.18 }} />
        <Center>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 30 }}>
            <Show from={2} enter="fade">
              <Kicker text={kicker} font={kit.fonts.body} color={kit.colors.accent} />
            </Show>
            <div style={{ width: 520 * rule, height: 3, background: kit.colors.accent }} />
            <Show from={12} enter="rise">
              <div morph="title" style={{ fontFamily: kit.fonts.display, fontSize: 120, fontWeight: 600, letterSpacing: -3, color: kit.colors.ink, whiteSpace: "nowrap" }}>{title}</div>
            </Show>
          </div>
        </Center>
      </Stage>
    );
  },
});
