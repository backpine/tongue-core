import { Fill, now, scene, Show, Stage, t } from "@tongue-core/film";
import { brand } from "../kit/brand.ts";
import { SAFE } from "../kit/ui.tsx";

// The substance: a title and the points, each arriving with its number, centred in the safe area.
// Every row has its own height from the start, so the list doesn't move as points arrive. The
// scene lasts as long as its list needs.

const STEP = 16;
/** Frames the scene lasts with `count` points: room for each to land, then a beat to read them. */
const lengthOf = (count: number) => 30 + count * STEP + 40;

export default scene({
  name: "points",
  kit: brand,
  props: {
    title: t.string({ maxLength: 20 }),
    points: t.list(t.string({ maxLength: 36 }), { minLength: 1, maxLength: 4 }),
  },
  duration: ({ points }) => lengthOf(points.length),
  render: ({ title, points }, kit) => {
    const shown = now().progress(0, lengthOf(points.length), "linear");
    return (
      <Stage>
        <Fill color={kit.colors.paper} />
        <div style={{ position: "absolute", left: SAFE.side, right: SAFE.right, top: SAFE.top, bottom: SAFE.bottom, display: "flex", flexDirection: "column", justifyContent: "center", gap: 56 }}>
          <div style={{ height: 116 }}>
            <Show from={4} enter="rise">
              <div style={{ fontFamily: kit.fonts.display, fontSize: 100, fontWeight: 700, letterSpacing: -2, color: kit.colors.ink, whiteSpace: "nowrap" }}>{title}</div>
            </Show>
          </div>
          {points.map((point, i) => (
            <div style={{ display: "flex", alignItems: "center", gap: 36, height: 140 }}>
              <div style={{ width: 108, height: 108 }}>
                <Show from={20 + i * STEP} enter="pop">
                  <div style={{ width: 108, height: 108, borderRadius: 54, background: kit.colors.accent, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: kit.fonts.body, fontSize: 54, fontWeight: 800, color: kit.colors.paper }}>{String(i + 1)}</div>
                </Show>
              </div>
              <Show from={24 + i * STEP} enter="rise">
                <div style={{ width: 690, fontFamily: kit.fonts.body, fontSize: 56, fontWeight: 600, lineHeight: 1.12, color: kit.colors.ink }}>{point}</div>
              </Show>
            </div>
          ))}
        </div>
        <div style={{ position: "absolute", left: SAFE.side, bottom: SAFE.bottom - 40, width: 1080 - SAFE.side - SAFE.right, height: 8, borderRadius: 4, background: "rgba(29,26,22,0.12)" }}>
          <div style={{ width: `${shown * 100}%`, height: 8, borderRadius: 4, background: kit.colors.accent }} />
        </div>
      </Stage>
    );
  },
});
