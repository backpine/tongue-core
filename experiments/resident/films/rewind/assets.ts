import { audio, font, video } from "@tongue-core/film";

// Every file the film uses, declared once. Paths are relative to the project.

export const inter = font("assets/fonts/Inter.woff2");
export const pulse = audio("https://media.tongue.dev/c8j59wkr8fzr", {
  name: "pulse",
  sha256: "b35898995e13feda0afc2bb721dd8548fde3c37f0af26d3f42725b5b06803433",
});
export const orbit = video("https://media.tongue.dev/jrkb3w3sdn2m", {
  name: "orbit",
  sha256: "dac9af69a479bdbf243ee1d57f1bbff1179026f86778c228be9e9db03ab82b84",
  maxSize: 1920,
});
