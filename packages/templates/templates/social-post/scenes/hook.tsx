import { math, now, scene, Show, Stage, t } from "@tongue-core/film";
import { brand } from "../kit/brand.ts";
import { full, Pill, SAFE, Words } from "../kit/ui.tsx";

// The first second decides whether anyone stays: a photo drifting in, and the headline landing
// word by word in the lower third, above the app's caption.

export default scene({
  name: "hook",
  kit: brand,
  props: {
    /** The headline, one string per line (three short lines read best). */
    lines: t.list(t.string({ maxLength: 18 }), { minLength: 1, maxLength: 3 }),
    /** A word of the headline to colour with the accent. */
    highlight: t.optional(t.string()),
    photo: t.image(),
  },
  duration: 75,
  keys: ["handle"],
  render: ({ lines, highlight, photo }, kit) => {
    const drift = now().progress(0, 75, "linear");
    return (
      <Stage>
        <img src={photo} style={{ ...full, objectFit: "cover", objectPosition: [0.62, 0.5], scale: math.lerp(1.12, 1.24, drift) }} />
        <div style={{ ...full, background: "linear-gradient(180deg, rgba(10,8,30,0.55) 0%, rgba(10,8,30,0) 30%, rgba(10,8,30,0.15) 55%, rgba(10,8,30,0.92) 100%)" }} />
        <div style={{ position: "absolute", left: SAFE.side, top: SAFE.top }}>
          <Show from={2} enter="fade">
            <div morph="handle">
              <Pill text={kit.handle} font={kit.fonts.body} color={kit.colors.ink} background={kit.colors.paper} />
            </div>
          </Show>
        </div>
        <div style={{ position: "absolute", left: SAFE.side, right: SAFE.right, bottom: SAFE.bottom }}>
          <Words lines={lines} highlight={highlight} from={8} size={104} font={kit.fonts.display} color={kit.colors.paper} accent={kit.colors.accent} />
        </div>
      </Stage>
    );
  },
});
