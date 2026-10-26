import { enter, exit } from "@tongue-core/film";

// The film's motion vocabulary, in one place.

/** Words and chips that land with a little bounce. */
export const pop = enter({ from: { scale: 0.55, y: 18, opacity: 0 }, spring: { stiffness: 380, damping: 21 } });
/** Panels and lines that slide up into place. */
export const rise = enter({ from: { y: 30, opacity: 0, blur: 5 }, frames: 16, ease: "settle" });
/** Contents arriving inside a morphing window: a short, clean slide. */
export const arrive = enter({ from: { y: 18, opacity: 0 }, frames: 12, ease: "settle" });
/** Kinetic words: a quick scale from small with a soft blur. */
export const land = enter({ from: { scale: 0.72, y: 26, opacity: 0, blur: 10 }, spring: { stiffness: 300, damping: 24 } });
/** A line of words leaving: down and out of focus. */
export const drop = exit({ to: { y: 34, opacity: 0, blur: 10 }, frames: 9, ease: "in" });
export const lift = exit({ to: { y: -30, opacity: 0, blur: 10 }, frames: 10, ease: "in" });
export const fadeOut = exit({ to: { opacity: 0 }, frames: 8, ease: "in" });
