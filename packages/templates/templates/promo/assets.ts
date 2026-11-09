import { font, image, video } from "@tongue-core/film";

// Every file the film uses, declared once. Paths are relative to the project.

export const fraunces = font("assets/fonts/Fraunces.woff2");
export const inter = font("assets/fonts/Inter.woff2");
/** Generated footage of an aurora, 4 seconds; swap in your own. */
export const aurora = video("assets/video/aurora.mp4");
/** A generated dusk landscape. */
export const dusk = image("assets/images/dusk.jpg", { maxSize: 2000 });

// Application media normally uses hosted URLs, declared here before rendering.
// Example: video("https://cdn.example/screen.mp4", { name: "screen", sha256: "<64 hex digits>" }).
// A portable build uses the host media store or an asset's prepared manifest URL.
