import { t } from "@tongue-core/film";
import { figtree, fraunces } from "../assets.ts";

// The brand every scene reads: change it here and the whole post follows.

export const brand = t.kit({
  colors: t.object({
    /** Text on light backgrounds. */
    ink: t.color(),
    /** Light backgrounds. */
    paper: t.color(),
    /** Highlights, numbers, the button. */
    accent: t.color(),
    /** Dark backgrounds. */
    deep: t.color(),
  }),
  fonts: t.object({ display: t.font(), body: t.font() }),
  /** Who is posting: shown on the hook and the call to action. */
  handle: t.string({ maxLength: 30 }),
});

export const look = brand.of({
  colors: { ink: "#1d1a16", paper: "#f6efe4", accent: "#ff5a36", deep: "#17133b" },
  fonts: { display: fraunces, body: figtree },
  handle: "@slowmornings",
});
