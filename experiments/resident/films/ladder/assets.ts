import { audio, font, video } from "@tongue-core/film";

// Every file the film uses, declared once. Paths are relative to the project.

export const inter = font("assets/fonts/Inter.woff2");
export const pulse = audio("https://media.tongue.dev/c8j59wkr8fzr", {
  name: "pulse",
  sha256: "b35898995e13feda0afc2bb721dd8548fde3c37f0af26d3f42725b5b06803433",
});
export const overlay = video("https://media.tongue.dev/d2bpc92s7e1w", {
  name: "overlay",
  sha256: "f5cecd624f430eb0b320906def4c5f680716a9e61af2f8803c5cf1afbffcdf7a",
  maxSize: 1628,
});
