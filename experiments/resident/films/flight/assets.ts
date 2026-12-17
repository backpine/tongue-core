import { video } from "@tongue-core/film";
import { font } from "@tongue-core/film";

// Every file the film uses, declared once. Paths are relative to the project.

export const inter = font("assets/fonts/Inter.woff2");

export const room = video("https://media.tongue.dev/19kgkd6p7c9a", { name: "room", sha256: "afc9877e78f7d5637786751d78ccadb68b10ed363d5de1e28118eebe4b84a262" });

export const subject = video("https://media.tongue.dev/p0en81m5ytwz", { name: "subject", sha256: "d4d5156121d6a38ce6fb77cfd21a5ee8707c44155c7ff46fbaa7b763b3d449f3", maxSize: 1920 });
