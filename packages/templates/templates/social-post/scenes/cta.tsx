import { Fill, math, now, scene, Show, Stage, t } from "@tongue-core/film";
import { brand } from "../kit/brand.ts";
import { full, SAFE } from "../kit/ui.tsx";

// What to do next, big, with a button that breathes so the eye comes back to it.

export default scene({
  name: "cta",
  kit: brand,
  props: {
    action: t.string({ maxLength: 26 }),
    detail: t.string({ maxLength: 40 }),
  },
  duration: 80,
  keys: ["handle"],
  render: ({ action, detail }, kit) => {
    const since = Math.max(0, now().frame - 30);
    const breath = 0.5 - 0.5 * math.cos((since / 30) * 2 * math.PI * 0.75);
    return (
      <Stage>
        <Fill color={kit.colors.deep} />
        <div style={{ ...full, background: `radial-gradient(circle at 50% 42%, ${kit.colors.accent} 0%, rgba(0,0,0,0) 55%)`, opacity: 0.35 }} />
        <div style={{ position: "absolute", left: SAFE.side, right: SAFE.side, top: SAFE.top + 260, display: "flex", flexDirection: "column", alignItems: "center", gap: 40 }}>
          <Show from={4} enter="rise">
            <div style={{ fontFamily: kit.fonts.display, fontSize: 92, fontWeight: 700, letterSpacing: -2, color: kit.colors.paper, textAlign: "center" }}>{action}</div>
          </Show>
          <Show from={14} enter="fade">
            <div style={{ fontFamily: kit.fonts.body, fontSize: 44, color: kit.colors.paper, opacity: 0.75, textAlign: "center" }}>{detail}</div>
          </Show>
          <Show from={24} enter="pop">
            <div morph="handle" style={{ marginTop: 40, padding: "30px 64px", borderRadius: 60, background: kit.colors.accent, color: kit.colors.paper, fontFamily: kit.fonts.body, fontSize: 48, fontWeight: 800, scale: 1 + 0.045 * breath, boxShadow: `0 0 0 ${(18 * breath).toFixed(1)}px rgba(255,255,255,${(0.2 * (1 - breath)).toFixed(3)})` }}>{`Follow ${kit.handle}`}</div>
          </Show>
        </div>
      </Stage>
    );
  },
});
