import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { font, type Child } from "@tongue-core/film";
import { evaluate } from "../src/evaluate/evaluate.ts";
import { layout, type LBox } from "../src/layout/layout.ts";
import { FontLibrary } from "../src/text/fonts.ts";
import { parseFont } from "../src/text/ttf.ts";
import { woff2ToSfnt } from "../src/text/woff2.ts";

// Shared by the engine's tests: a real font, and markup evaluated and laid out at a frame.

const fonts = join(import.meta.dir, "fixtures/fonts");
export const inter = font("Inter.woff2", { name: "inter" });
export const interBytes = woff2ToSfnt(new Uint8Array(readFileSync(join(fonts, "Inter.woff2"))), (b) => new Uint8Array(brotliDecompressSync(b)));

export function fontLibrary(): FontLibrary {
  const library = new FontLibrary();
  library.add(inter, parseFont(interBytes));
  return library;
}

const library = fontLibrary();
export const env = { fonts: library, imageSize: () => ({ width: 100, height: 50 }) };
export const evalEnv = { fps: 30, width: 1920, height: 1080, soundWindow: 1, videoFrame: (_asset: string, seconds: number) => Math.floor(seconds * 30) };

/** Evaluates markup at a frame and lays it out on a 1920×1080 stage. */
export function lay(markup: Child, frame = 0): LBox {
  return layout(evaluate([markup], frame, evalEnv).root, 1920, 1080, env);
}

export const byId = (lb: LBox, id: string): LBox | null => (lb.box.id === id ? lb : lb.children.map((c) => byId(c, id)).find((x) => x !== null) ?? null);
export const box = (lb: LBox | null) => (lb ? [lb.x, lb.y, lb.w, lb.h].map((v) => Math.round(v * 100) / 100) : null);
