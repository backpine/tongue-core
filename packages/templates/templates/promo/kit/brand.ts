import { t } from "@tongue-core/film";
import { fraunces, inter } from "../assets.ts";

// The brand every scene reads: change it here and the whole promo follows.

export const brand = t.kit({
  colors: t.object({
    /** Text. */
    ink: t.color(),
    /** Rules, kickers, the end card's mark. */
    accent: t.color(),
    /** Backgrounds. */
    deep: t.color(),
  }),
  fonts: t.object({ display: t.font(), body: t.font() }),
});

export const look = brand.of({
  colors: { ink: "#f4f1ea", accent: "#5eead4", deep: "#0b0d17" },
  fonts: { display: fraunces, body: inter },
});
