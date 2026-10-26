import { scene, Show, Stage, t, Typing } from "@tongue-core/film";
import { brand } from "../kit/brand.ts";
import { full } from "../kit/ui.tsx";

// A quote over a still: typed out over a soft shade, then who said it.

export default scene({
  name: "caption",
  kit: brand,
  props: {
    quote: t.string({ maxLength: 60 }),
    credit: t.string({ maxLength: 30 }),
  },
  duration: 70,
  render: ({ quote, credit }, kit) => (
    <Stage>
      <div style={{ ...full, background: "linear-gradient(180deg, rgba(0,0,0,0) 45%, rgba(0,0,0,0.55) 100%)" }} />
      <div style={{ position: "absolute", left: 120, right: 120, bottom: 120, display: "flex", flexDirection: "column", gap: 18 }}>
        <div style={{ fontFamily: kit.fonts.display, fontSize: 60, fontWeight: 500, color: kit.colors.ink, height: 80 }}>
          <Typing at={4} cps={34}>{`“${quote}”`}</Typing>
        </div>
        <Show from={44} enter="fade">
          <div style={{ fontFamily: kit.fonts.body, fontSize: 30, color: kit.colors.ink, opacity: 0.8 }}>{`— ${credit}`}</div>
        </Show>
      </div>
    </Stage>
  ),
});
