import { video } from "@tongue-core/film";
import { font } from "@tongue-core/film";

// Every file the film uses, declared once. Paths are relative to the project.

export const inter = font("assets/fonts/Inter.woff2");

export const orbit = video("https://media.tongue.dev/jrkb3w3sdn2m", { name: "orbit", sha256: "dac9af69a479bdbf243ee1d57f1bbff1179026f86778c228be9e9db03ab82b84", maxSize: 1920 });

export const signal = video("https://media.tongue.dev/5y591eb2t0bx", { name: "signal", sha256: "97059f87b78c0bc3c1d1ce7ba938d2c8f8d0a856f155d9b8a3014e93c773dd12", maxSize: 1920 });
