import { font, image, video } from "@tongue-core/film";

// Every file the film uses, declared once. Paths are relative to the project.

export const fraunces = font("assets/fonts/Fraunces.woff2");
export const inter = font("assets/fonts/Inter.woff2");
/** Generated footage of an aurora, 4 seconds; swap in your own. */
export const aurora = video("assets/video/aurora.mp4");
/** A generated dusk landscape. */
export const dusk = image("assets/images/dusk.jpg", { maxSize: 2000 });
