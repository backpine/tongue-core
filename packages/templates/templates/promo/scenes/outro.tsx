import { Center, Fill, now, scene, Show, Stage, t } from "@tongue-core/film";
import { brand } from "../kit/brand.ts";

// The end card: the line people should remember, and where to go.

export default scene({
  name: "outro",
  kit: brand,
  props: {
    headline: t.string({ maxLength: 32 }),
    url: t.string({ maxLength: 40 }),
  },
  duration: 90,
  keys: ["title"],
  render: ({ headline, url }, kit) => {
    const underline = now().progress(30, 54, "glide");
    return (
      <Stage>
        <Fill color={kit.colors.deep} />
        <Center>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 26 }}>
            <Show from={4} enter="pop">
              <div morph="title" style={{ fontFamily: kit.fonts.display, fontSize: 104, fontWeight: 600, letterSpacing: -2, color: kit.colors.ink, whiteSpace: "nowrap" }}>{headline}</div>
            </Show>
            <Show from={18} enter="rise">
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
                <div style={{ fontFamily: kit.fonts.body, fontSize: 40, fontWeight: 600, color: kit.colors.accent }}>{url}</div>
                <div style={{ width: 420 * underline, height: 3, background: kit.colors.accent }} />
              </div>
            </Show>
          </div>
        </Center>
      </Stage>
    );
  },
});
