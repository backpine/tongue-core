import { audio, font, video } from "@tongue-core/film";

// Every file the film uses, declared once. Paths are relative to the project.

export const inter = font("assets/fonts/Inter.woff2");
export const pulse = audio("https://media.tongue.dev/c8j59wkr8fzr", {
  name: "pulse",
  sha256: "b35898995e13feda0afc2bb721dd8548fde3c37f0af26d3f42725b5b06803433",
});
export const signal = video("https://media.tongue.dev/5y591eb2t0bx", {
  name: "signal",
  sha256: "97059f87b78c0bc3c1d1ce7ba938d2c8f8d0a856f155d9b8a3014e93c773dd12",
  maxSize: 960,
});
