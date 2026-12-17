import { video } from "@tongue-core/film";
import { audio, font } from "@tongue-core/film";

// Every file the film uses, declared once. Paths are relative to the project.

export const inter = font("assets/fonts/Inter.woff2");

export const dial = video("https://media.tongue.dev/c9cpw1rgg74m", {
  name: "dial",
  sha256: "c5783c30f8e631ad97438455f874356cdefbfd698ac9fa1fd34665c87adb3c0d",
  maxSize: 1920,
});
export const pulse = audio("https://media.tongue.dev/c8j59wkr8fzr", {
  name: "pulse",
  sha256: "b35898995e13feda0afc2bb721dd8548fde3c37f0af26d3f42725b5b06803433",
});
