import { audio, font, video } from "@tongue-core/film";

// Every file the film uses, declared once. Paths are relative to the project.

export const inter = font("assets/fonts/Inter.woff2");
export const pulse = audio("https://media.tongue.dev/c8j59wkr8fzr", {
  name: "pulse",
  sha256: "b35898995e13feda0afc2bb721dd8548fde3c37f0af26d3f42725b5b06803433",
});
export const overlay = video("https://media.tongue.dev/gc9n81701ts5", {
  name: "overlay",
  sha256: "0588af8586d0ffc3a8da0f562c9734add1009f7c3d4197a08def0f1378cc909d",
  maxSize: 1080,
});
