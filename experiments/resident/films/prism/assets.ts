import { audio } from "@tongue-core/film";
import { font } from "@tongue-core/film";

// Every file the film uses, declared once. Paths are relative to the project.

export const inter = font("assets/fonts/Inter.woff2");

export const pulse = audio("assets/prism.wav", { name: "pulse" });
