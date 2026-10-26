import { audio, font, image, video } from "@tongue-core/film";

// The test project's assets. Nothing here is imported or drawn in the project package's tests,
// which only build and plan, so the files don't need to exist.

export const inter = font("assets/fonts/Inter.woff2");
export const hero = image("assets/images/hero.jpg", { maxSize: 1200 });
export const kitchen = video("assets/video/kitchen.mp4");
export const tone = audio("assets/audio/tone.m4a");
