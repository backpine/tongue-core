import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { font } from "@tongue-core/film";
import type { FontInstance } from "../src/text/font-types.ts";
import { FontLibrary } from "../src/text/fonts.ts";
import { Bin, FontError, checksum, readTables } from "../src/text/sfnt.ts";
import { parseFont } from "../src/text/ttf.ts";
import { woff2ToSfnt } from "../src/text/woff2.ts";

const fontsDir = join(import.meta.dir, "fixtures/fonts");
const brotli = (input: Uint8Array): Uint8Array => brotliDecompressSync(input);
const load = (name: string) => woff2ToSfnt(readFileSync(join(fontsDir, `${name}.woff2`)), brotli);
const names = ["Inter", "Fraunces", "Figtree"];

/** Width of a string at 100px: advances plus pair kerning, the way the shaper adds them. */
function width(inst: FontInstance, text: string): number {
  let x = 0;
  let prev = -1;
  for (const ch of text) {
    const g = inst.glyphFor(ch.codePointAt(0) ?? 0);
    if (prev >= 0) x += inst.kern(prev, g);
    x += inst.advance(g);
    prev = g;
  }
  return (x * 100) / inst.metrics.unitsPerEm;
}

describe("woff2ToSfnt", () => {
  for (const name of names) {
    test(`${name}: rebuilt sfnt has valid checksums`, () => {
      const ttf = load(name);
      expect(checksum(ttf)).toBe(0xb1b0afba);
      for (const t of readTables(ttf).values()) {
        const data = Uint8Array.from(ttf.subarray(t.offset, t.offset + t.length));
        if (t.tag === "head") new DataView(data.buffer).setUint32(8, 0);
        expect(checksum(data)).toBe(t.checksum);
      }
    });
  }

  test("rejects data that isn't WOFF2", () => {
    expect(() => woff2ToSfnt(new Uint8Array(64), brotli)).toThrow(FontError);
  });
});

describe("parseFont", () => {
  test("reads family names and axes", () => {
    expect(names.map((n) => parseFont(load(n)).familyName)).toEqual(["Inter", "Fraunces", "Figtree"]);
    expect(parseFont(load("Inter")).axes.map((a) => a.tag)).toEqual(["opsz", "wght"]);
  });

  for (const name of names) {
    test(`${name}: every glyph decodes at the corners of the design space`, () => {
      const font = parseFont(load(name));
      const corners: ReadonlyArray<Readonly<Record<string, number>>> = [
        {},
        Object.fromEntries(font.axes.map((a) => [a.tag, a.min])),
        Object.fromEntries(font.axes.map((a) => [a.tag, a.max])),
      ];
      for (const settings of corners) {
        const inst = font.instance(settings);
        for (let g = 0; g < font.glyphCount; g++) {
          const verbs = inst.outline(g);
          for (const v of verbs) {
            if (v.kind !== "close") expect(Number.isFinite(v.x) && Number.isFinite(v.y)).toBe(true);
          }
          expect(Number.isFinite(inst.advance(g))).toBe(true);
        }
      }
    });
  }

  test("instance keys name every axis, sorted, and instances are cached", () => {
    const font = parseFont(load("Inter"));
    const inst = font.instance({ wght: 600, opsz: 24 });
    expect(inst.key).toMatch(/^\d+:Inter opsz=24 wght=600$/);
    expect(font.instance({ opsz: 24, wght: 600 })).toBe(inst);
    expect(font.instance({ wght: 5000 }).key).toMatch(/^\d+:Inter opsz=14 wght=900$/);
  });

  test("weight changes outlines and advances (gvar + HVAR)", () => {
    const font = parseFont(load("Inter"));
    const regular = font.instance({ wght: 400 });
    const bold = font.instance({ wght: 800 });
    const n = regular.glyphFor("n".codePointAt(0) ?? 0);
    expect(bold.advance(n)).toBeGreaterThan(regular.advance(n));
    expect(bold.outline(n)).not.toEqual(regular.outline(n));
  });

  test("composite glyphs flatten into their components", () => {
    const inst = parseFont(load("Inter")).instance({ wght: 800 });
    const e = inst.outline(inst.glyphFor("e".codePointAt(0) ?? 0));
    const eAcute = inst.outline(inst.glyphFor("é".codePointAt(0) ?? 0));
    const contours = (verbs: ReadonlyArray<{ readonly kind: string }>) => verbs.filter((v) => v.kind === "move").length;
    expect(contours(eAcute)).toBe(contours(e) + 1);
  });

  // Widths measured in Chrome (tools/oracle/font-widths.ts) at 100px, kerning on, no ligatures.
  test.each([
    ["Inter", { opsz: 14, wght: 400 }, "Ridgecraft Roofing", 879.25],
    ["Inter", { opsz: 14, wght: 800 }, "AVATAR Toyota WAVE", 1094.88],
    ["Inter", { opsz: 32, wght: 800 }, "Every client you have.", 1025.88],
    ["Fraunces", { opsz: 72, wght: 600 }, "café niño façade", 711.06],
    ["Figtree", { wght: 800 }, "AVATAR Toyota WAVE", 1040.41],
    ["Figtree", { wght: 800 }, "Hamburgefonstiv", 819.41],
  ])("%s %o %p matches Chrome's width", (name, settings, text, chrome) => {
    const inst = parseFont(load(name)).instance(settings);
    expect(Math.abs(width(inst, text) - chrome)).toBeLessThan(0.05);
  });

  test("rejects malformed and unsupported fonts with FontError", () => {
    expect(() => parseFont(new Uint8Array(8))).toThrow(FontError);
    const ttf = load("Inter");
    expect(() => parseFont(ttf.subarray(0, 400))).toThrow(FontError);
    const otto = Uint8Array.from(ttf);
    new DataView(otto.buffer).setUint32(0, 0x4f54544f);
    expect(() => parseFont(otto)).toThrow(/CFF/);
  });

  test("bounds-checked reads", () => {
    const bin = new Bin(new Uint8Array([1, 2, 3]));
    expect(bin.u16(1)).toBe(0x0203);
    expect(() => bin.u16(2)).toThrow(FontError);
  });
});

describe("two files of one family", () => {
  // Upright and italic cuts of a variable family share a family name and axis values. They are
  // different fonts: their glyph ids mean different shapes.
  test("are separate instances, so their glyphs never mix", () => {
    const upright = parseFont(load("Inter")), italic = parseFont(load("Inter"));
    expect(upright.familyName).toBe(italic.familyName);
    expect(upright.instance({}).key).not.toBe(italic.instance({}).key);
    const library = new FontLibrary();
    const a = font("family-upright.ttf"), b = font("family-italic.ttf");
    library.add(a, upright);
    library.add(b, italic);
    expect(library.resolve(a, 400, 20).id).not.toBe(library.resolve(b, 400, 20).id);
  });

  test("a file's own instances stay shared", () => {
    const file = parseFont(load("Inter"));
    expect(file.instance({}).key).toBe(file.instance({}).key);
    expect(file.instance({})).toBe(file.instance({}));
  });
});
