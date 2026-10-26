import { Center, Fill, now, scene, Show, Stage, t } from "@tongue-core/film";
import { inter } from "../assets.ts";

// A headline that rises in over a line drawn underneath it, with an optional line of detail. Each
// part has its own fixed height, so nothing moves when the next part appears.

export default scene({
  name: "title",
  props: {
    headline: t.string({ maxLength: 48 }),
    subline: t.optional(t.string({ maxLength: 80 })),
  },
  duration: 90,
  keys: ["headline"],
  render: ({ headline, subline }) => {
    const line = now().progress(14, 44, "glide");
    return (
      <Stage>
        <Fill color="#0f1115" />
        <Center>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 28 }}>
            <div style={{ height: 136, display: "flex", alignItems: "center" }}>
              <Show from={4} enter="rise">
                <div morph="headline" style={{ fontFamily: inter, fontSize: 112, fontWeight: 700, letterSpacing: -3, color: "#f5f3ee", whiteSpace: "nowrap" }}>{headline}</div>
              </Show>
            </div>
            <div style={{ width: 640 * line, height: 6, borderRadius: 3, background: "#ff7a45" }} />
            {subline ? (
              <div style={{ height: 52 }}>
                <Show from={26} enter="fade">
                  <div style={{ fontFamily: inter, fontSize: 40, color: "#a9adb6", whiteSpace: "nowrap" }}>{subline}</div>
                </Show>
              </div>
            ) : null}
          </div>
        </Center>
      </Stage>
    );
  },
});
