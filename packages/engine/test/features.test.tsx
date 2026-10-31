import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { Camera, Clip, Film, font, Mask, MotionBlur, now, planFilm, Pointer, Track, Transition, Typing, type BlendMode, type Child, type Corners, type FontAsset, type Node } from "@tongue-core/film";
import { isFontAsset } from "@tongue-core/film/model";
import { jsx } from "@tongue-core/film/jsx-runtime";
import type { LoadedAssets } from "../src/assets/store.ts";
import { evaluate } from "../src/evaluate/evaluate.ts";
import type { Box } from "../src/evaluate/tree.ts";
import { FilmRenderer } from "../src/render/renderer.ts";
import { parseFont } from "../src/text/ttf.ts";
import { woff2ToSfnt } from "../src/text/woff2.ts";
import { evalEnv, fontLibrary, inter, interBytes } from "./helpers.ts";

// Drawing features, each proved on real pixels through the whole engine and the wasm raster.

const W = 200, H = 100;
const frauncesBytes = woff2ToSfnt(new Uint8Array(readFileSync(join(import.meta.dir, "fixtures/fonts/Fraunces.woff2"))), (b) => new Uint8Array(brotliDecompressSync(b)));
const assets = (): LoadedAssets => ({ fonts: fontLibrary(), images: new Map(), audio: new Map(), videos: new Map() });

/** Draws markup on a black stage and returns a pixel reader. */
export async function draw(markup: Child, frame = 0) {
  const film = <Film width={W} height={H} fps={30} background="#000000"><Track><Clip duration={60}>{markup}</Clip></Track></Film>;
  const renderer = await FilmRenderer.create(planFilm(film), assets());
  renderer.render(frame);
  const rgba = renderer.rgba8();
  return (x: number, y: number) => [...rgba.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
}

const near = (got: ReadonlyArray<number>, want: ReadonlyArray<number>, tolerance = 3) =>
  got.length === want.length && got.every((v, i) => Math.abs(v - (want[i] ?? 0)) <= tolerance);
const WHITE = [255, 255, 255], BLACK = [0, 0, 0];

describe("transformOrigin", () => {
  const box = (style: Record<string, unknown>) => <div style={{ position: "absolute", left: 50, top: 25, width: 40, height: 40, background: "#ffffff", ...style }} />;

  test("scale pivots at the center by default", async () => {
    const px = await draw(box({ scale: 2 }));
    expect(near(px(35, 45), WHITE)).toBe(true); // grew left past its old edge at x=50
    expect(near(px(25, 45), BLACK)).toBe(true);
  });

  test("[0, 0] keeps the top left corner still", async () => {
    const px = await draw(box({ scale: 2, transformOrigin: [0, 0] }));
    expect(near(px(52, 27), WHITE)).toBe(true);
    expect(near(px(48, 45), BLACK)).toBe(true); // nothing to the left of the pivot
    expect(near(px(125, 85), WHITE)).toBe(true); // doubled to the right and down
  });

  test("[1, 1] keeps the bottom right corner still", async () => {
    const px = await draw(box({ scale: 0.5, transformOrigin: [1, 1] }));
    expect(near(px(88, 63), WHITE)).toBe(true);
    expect(near(px(55, 30), BLACK)).toBe(true);
  });

  test("rotation pivots on it too", async () => {
    const px = await draw(<div style={{ position: "absolute", left: 100, top: 40, width: 60, height: 20, background: "#ffffff", rotate: 90, transformOrigin: [0, 0] }} />);
    expect(near(px(90, 70), WHITE)).toBe(true); // swung down, to the left of x=100
    expect(near(px(140, 50), BLACK)).toBe(true);
  });

  test("a wrong value says what to write", async () => {
    await expect(draw(jsx("div", { style: { transformOrigin: [1] } }))).rejects.toThrow(/transformOrigin: expected \[x, y\]/);
  });
});

describe("stroke", () => {
  const line = (props: Record<string, unknown>) => (
    <svg viewBox="0 0 200 100" style={{ position: "absolute", left: 0, top: 0, width: 200, height: 100 }}>
      {jsx("path", { d: "M20 50H180", stroke: "#ffffff", strokeWidth: 10, ...props })}
    </svg>
  );

  test("draws the outline, and no fill unless asked", async () => {
    const px = await draw(<svg viewBox="0 0 200 100" style={{ position: "absolute", left: 0, top: 0, width: 200, height: 100 }}>
      <path d="M50 20H150V80H50Z" stroke="#ffffff" strokeWidth={6} />
    </svg>);
    expect(near(px(100, 20), WHITE)).toBe(true);
    expect(near(px(100, 50), BLACK)).toBe(true); // inside stays empty
  });

  test("a path with both fills first, then strokes over it", async () => {
    const px = await draw(<svg viewBox="0 0 200 100" style={{ position: "absolute", left: 0, top: 0, width: 200, height: 100 }}>
      <path d="M50 20H150V80H50Z" fill="#ff0000" stroke="#ffffff" strokeWidth={6} />
    </svg>);
    expect(near(px(100, 50), [255, 0, 0])).toBe(true);
    expect(near(px(100, 20), WHITE)).toBe(true);
  });

  test("a path without a stroke still fills with the text color", async () => {
    const px = await draw(<div style={{ color: "#00ff00" }}><svg viewBox="0 0 200 100" style={{ position: "absolute", left: 0, top: 0, width: 200, height: 100 }}><path d="M50 20H150V80H50Z" /></svg></div>);
    expect(near(px(100, 50), [0, 255, 0])).toBe(true);
  });

  test("fill none means no fill", async () => {
    const px = await draw(<svg viewBox="0 0 200 100" style={{ position: "absolute", left: 0, top: 0, width: 200, height: 100 }}><path d="M50 20H150V80H50Z" fill="none" /></svg>);
    expect(near(px(100, 50), BLACK)).toBe(true);
  });

  test("trim shows only that share of the line", async () => {
    const px = await draw(line({ trim: 0.5 }));
    expect(near(px(60, 50), WHITE)).toBe(true);
    expect(near(px(140, 50), BLACK)).toBe(true);
  });

  test("caps reach past the end or don't", async () => {
    expect(near((await draw(line({ strokeCap: "butt" })))(15, 50), BLACK)).toBe(true);
    expect(near((await draw(line({ strokeCap: "square" })))(17, 50), WHITE)).toBe(true);
    expect(near((await draw(line({ strokeCap: "round" })))(17, 50), WHITE)).toBe(true);
  });

  test("width is in viewBox units, so it scales with the svg", async () => {
    const px = await draw(<svg viewBox="0 0 20 10" style={{ position: "absolute", left: 0, top: 0, width: 200, height: 100 }}><path d="M2 5H18" stroke="#ffffff" strokeWidth={1} /></svg>);
    expect(near(px(100, 47), WHITE)).toBe(true); // one unit is 10 px wide
    expect(near(px(100, 40), BLACK)).toBe(true);
  });

  test("corners: a miter reaches the corner, a bevel cuts it", async () => {
    const corner = (join: string) => draw(<svg viewBox="0 0 200 100" style={{ position: "absolute", left: 0, top: 0, width: 200, height: 100 }}>{jsx("path", { d: "M40 80V30H160", stroke: "#ffffff", strokeWidth: 20, strokeJoin: join })}</svg>);
    expect(near((await corner("miter"))(32, 22), WHITE)).toBe(true);
    expect(near((await corner("bevel"))(32, 22), BLACK)).toBe(true);
  });

  test("wrong props say what to write", async () => {
    await expect(draw(line({ strokeCap: "flat" }))).rejects.toThrow(/strokeCap: expected one of butt, round, square/);
    await expect(draw(line({ strokeJoin: "sharp" }))).rejects.toThrow(/strokeJoin: expected one of miter, round, bevel/);
    await expect(draw(line({ strokeWidth: -1 }))).rejects.toThrow(/strokeWidth: expected a number of at least 0/);
    await expect(draw(line({ trim: [1, 2, 3] }))).rejects.toThrow(/trim: expected a fraction or \[from, to\]/);
    await expect(draw(<svg viewBox="0 0 1 1">{jsx("path", { d: "M0 0H1", trim: 0.5 })}</svg>)).rejects.toThrow(/trim needs a stroke/);
  });
});

describe("color filters", () => {
  const swatch = (style: Record<string, unknown>) => <div style={{ position: "absolute", left: 0, top: 0, width: 200, height: 100, background: "#804020", ...style }} />;

  test("contrast 1 and hue 0 change nothing", async () => {
    const px = await draw(swatch({ contrast: 1, hueRotate: 0 }));
    expect(near(px(100, 50), [128, 64, 32], 1)).toBe(true);
  });

  test("contrast 0 is flat grey, and above 1 spreads away from mid grey", async () => {
    expect(near((await draw(swatch({ contrast: 0 })))(100, 50), [128, 128, 128], 2)).toBe(true);
    const px = await draw(swatch({ contrast: 2 }));
    expect(near(px(100, 50), [128, 0, 0], 2)).toBe(true); // 0.25 and 0.125 fall below zero after doubling around 0.5
  });

  test("hueRotate turns colors: red through 120 degrees goes green", async () => {
    const px = await draw(swatch({ background: "#ff0000", hueRotate: 120 }));
    const [r = 0, g = 0, b = 0] = px(100, 50);
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
  });

  test("hueRotate 360 comes back round", async () => {
    expect(near((await draw(swatch({ hueRotate: 360 })))(100, 50), [128, 64, 32], 2)).toBe(true);
  });

  test("filters apply to a whole subtree", async () => {
    const px = await draw(<div style={{ position: "absolute", inset: 0, contrast: 0 }}><div style={{ width: 200, height: 100, background: "#ff0000" }} /></div>);
    expect(near(px(100, 50), [128, 128, 128], 2)).toBe(true);
  });
});

describe("blend modes", () => {
  const onto = (backdrop: string, top: string, blend: string) => (
    <div style={{ position: "absolute", inset: 0, background: backdrop }}>
      {jsx("div", { style: { position: "absolute", left: 0, top: 0, width: 100, height: 100, background: top, blend } })}
    </div>
  );
  const at = async (backdrop: string, top: string, blend: string) => (await draw(onto(backdrop, top, blend)))(50, 50);

  test("normal is the source", async () => {
    expect(near(await at("#808080", "#204060", "normal"), [32, 64, 96], 1)).toBe(true);
  });
  test("multiply darkens", async () => {
    expect(near(await at("#808080", "#808080", "multiply"), [64, 64, 64], 2)).toBe(true);
  });
  test("screen lightens", async () => {
    expect(near(await at("#808080", "#808080", "screen"), [192, 192, 192], 2)).toBe(true);
  });
  test("overlay follows the backdrop: dark gets darker, light gets lighter", async () => {
    expect(near(await at("#404040", "#404040", "overlay"), [32, 32, 32], 2)).toBe(true);
    expect(near(await at("#c0c0c0", "#c0c0c0", "overlay"), [224, 224, 224], 2)).toBe(true);
  });
  test("soft light of mid grey changes nothing", async () => {
    expect(near(await at("#4080c0", "#808080", "soft-light"), [64, 128, 192], 2)).toBe(true);
  });
  test("color dodge burns toward white, but black stays black", async () => {
    expect(near(await at("#808080", "#808080", "color-dodge"), [255, 255, 255], 2)).toBe(true);
    expect(near(await at("#000000", "#ffffff", "color-dodge"), [0, 0, 0], 1)).toBe(true);
  });

  test("the element's opacity scales its blend", async () => {
    const px = await draw(<div style={{ position: "absolute", inset: 0, background: "#808080" }}><div style={{ position: "absolute", left: 0, top: 0, width: 100, height: 100, background: "#000000", blend: "multiply", opacity: 0.5 }} /></div>);
    expect(near(px(50, 50), [64, 64, 64], 2)).toBe(true);
  });

  test("text blends with what is under its own glyphs only", async () => {
    const px = await draw(<div style={{ position: "absolute", inset: 0, background: "#808080", fontFamily: inter }}><div style={{ fontSize: 80, color: "#ffffff", blend: "multiply", whiteSpace: "nowrap" }}>H</div></div>);
    expect(near(px(195, 95), [128, 128, 128], 1)).toBe(true);
  });

  test("a group with opacity isolates blending inside it", async () => {
    // Multiply against an empty group has nothing to darken: it lands as its own color.
    const px = await draw(<div style={{ position: "absolute", inset: 0, background: "#ffffff" }}><div style={{ position: "absolute", inset: 0, opacity: 0.999 }}><div style={{ position: "absolute", inset: 0, background: "#ff0000", blend: "multiply" }} /></div></div>);
    expect(near(px(50, 50), [255, 0, 0], 2)).toBe(true);
  });

  test("an unknown mode says which ones exist", async () => {
    await expect(draw(onto("#000000", "#000000", "dodge"))).rejects.toThrow(/blend: expected one of normal, multiply, screen, overlay, soft-light, color-dodge/);
  });
});

describe("Mask", () => {
  const WHITE_FILL = <div style={{ background: "#ffffff" }} />;
  const leftHalf = <div style={{ position: "absolute", left: 0, top: 0, width: 100, height: 100, background: "#000000" }} />;

  test("children show only through the shape", async () => {
    const px = await draw(<Mask by={leftHalf}>{WHITE_FILL}</Mask>);
    expect(near(px(50, 50), WHITE)).toBe(true);
    expect(near(px(150, 50), BLACK)).toBe(true);
  });

  test("invert shows everything but the shape", async () => {
    const px = await draw(<Mask invert by={leftHalf}>{WHITE_FILL}</Mask>);
    expect(near(px(50, 50), BLACK)).toBe(true);
    expect(near(px(150, 50), WHITE)).toBe(true);
  });

  test("what is under a cut-out shows through it: letters as a window", async () => {
    const px = await draw(
      <div style={{ position: "absolute", inset: 0, background: "#ff0000" }}>
        <Mask invert by={leftHalf}><div style={{ background: "#0000ff" }} /></Mask>
      </div>,
    );
    expect(near(px(50, 50), [255, 0, 0])).toBe(true);
    expect(near(px(150, 50), [0, 0, 255])).toBe(true);
  });

  test("the shape's color doesn't matter, only its alpha", async () => {
    const px = await draw(<Mask by={<div style={{ position: "absolute", inset: 0, background: "#ff00ff" }} />}><div style={{ background: "#00ff00" }} /></Mask>);
    expect(near(px(100, 50), [0, 255, 0])).toBe(true);
  });

  test("a gradient is a soft edge", async () => {
    const px = await draw(<Mask by={<div style={{ background: "linear-gradient(90deg, #000000, rgba(0,0,0,0))" }} />}>{WHITE_FILL}</Mask>);
    const at = (x: number) => px(x, 50)[0] ?? 0;
    expect(at(10)).toBeGreaterThan(230);
    expect(Math.abs(at(100) - 128)).toBeLessThan(5);
    expect(at(190)).toBeLessThan(25);
  });

  test("text is a shape", async () => {
    const px = await draw(
      <Mask by={<div style={{ fontFamily: inter, fontSize: 90, fontWeight: 900, color: "#000000", lineHeight: 1 }}>I</div>}>{WHITE_FILL}</Mask>,
    );
    const lit = Array.from({ length: 200 }, (_, x) => px(x, 45)[0] ?? 0).filter((v) => v > 200).length;
    expect(lit).toBeGreaterThan(5);
    expect(lit).toBeLessThan(60);
    expect(near(px(180, 45), BLACK)).toBe(true);
  });

  test("a path is a shape", async () => {
    const px = await draw(<Mask by={<svg viewBox="0 0 200 100"><path d="M0 0H200L0 100Z" fill="#000000" /></svg>}>{WHITE_FILL}</Mask>);
    expect(near(px(20, 20), WHITE)).toBe(true);
    expect(near(px(180, 80), BLACK)).toBe(true);
  });

  test("the shape animates and can reach far beyond its box", async () => {
    const zoom = <div style={{ position: "absolute", left: 95, top: 45, width: 10, height: 10, background: "#000000", scale: 40 }} />;
    const px = await draw(<Mask by={zoom}>{WHITE_FILL}</Mask>);
    expect(near(px(5, 5), WHITE)).toBe(true);
    expect(near(px(195, 95), WHITE)).toBe(true);
  });

  test("content inside can move beyond the box too", async () => {
    const px = await draw(
      <Mask by={<div style={{ position: "absolute", inset: 0, background: "#000000" }} />} style={{ left: 50, top: 25, width: 100, height: 50, position: "absolute" }}>
        <div style={{ width: 400, height: 400, background: "#ffffff", x: -100, y: -100 }} />
      </Mask>,
    );
    expect(near(px(100, 50), WHITE)).toBe(true);
    expect(near(px(20, 50), BLACK)).toBe(true); // outside the shape, however far the content reaches
  });

  test("the mask's style applies to the result", async () => {
    const px = await draw(<Mask by={leftHalf} style={{ opacity: 0.5 }}>{WHITE_FILL}</Mask>);
    expect(near(px(50, 50), [128, 128, 128], 3)).toBe(true);
    const moved = await draw(<Mask by={leftHalf} style={{ x: 100 }}>{WHITE_FILL}</Mask>);
    expect(near(moved(150, 50), WHITE)).toBe(true);
    expect(near(moved(50, 50), BLACK)).toBe(true);
  });

  test("a blurred shape feathers it", async () => {
    const px = await draw(<Mask by={<div style={{ position: "absolute", left: 0, top: 0, width: 100, height: 100, background: "#000000", blur: 6 }} />}>{WHITE_FILL}</Mask>);
    const edge = px(100, 50)[0] ?? 0;
    expect(edge).toBeGreaterThan(70);
    expect(edge).toBeLessThan(190);
    expect(near(px(50, 50), WHITE, 6)).toBe(true);
    expect(near(px(170, 50), BLACK, 6)).toBe(true);
  });

  test("masks nest: the result is both shapes", async () => {
    const top = <div style={{ position: "absolute", left: 0, top: 0, width: 200, height: 50, background: "#000000" }} />;
    const px = await draw(<Mask by={leftHalf}><Mask by={top}>{WHITE_FILL}</Mask></Mask>);
    expect(near(px(50, 25), WHITE)).toBe(true);
    expect(near(px(150, 25), BLACK)).toBe(true);
    expect(near(px(50, 75), BLACK)).toBe(true);
  });

  test("an empty shape hides everything; invert of it shows everything", async () => {
    expect(near((await draw(<Mask by={null}>{WHITE_FILL}</Mask>))(100, 50), BLACK)).toBe(true);
    expect(near((await draw(<Mask invert by={null}>{WHITE_FILL}</Mask>))(100, 50), WHITE)).toBe(true);
  });

  test("blend modes work inside and on a mask", async () => {
    const px = await draw(
      <div style={{ position: "absolute", inset: 0, background: "#808080" }}>
        <Mask by={leftHalf} style={{ blend: "multiply" }}><div style={{ background: "#808080" }} /></Mask>
      </div>,
    );
    expect(near(px(50, 50), [64, 64, 64], 2)).toBe(true);
    expect(near(px(150, 50), [128, 128, 128], 2)).toBe(true);
  });
});

describe("perspective and corners", () => {
  // Half white, half red: which side landed where is visible.
  const card = <div style={{ width: "100%", height: "100%", display: "flex" }}><div style={{ flex: 1, background: "#ffffff" }} /><div style={{ flex: 1, background: "#ff0000" }} /></div>;
  const RED = [255, 0, 0];
  const door = (style: Record<string, unknown>) => <div style={{ position: "absolute", left: 40, top: 20, width: 120, height: 60, ...style }}>{card}</div>;

  test("transformOrigin is a hinge: the pinned edge stays put while the rest swings", async () => {
    const px = await draw(door({ turn: 60, transformOrigin: [0, 0.5] }));
    expect(near(px(42, 50), WHITE)).toBe(true); // right beside the hinge
    expect(near(px(150, 50), BLACK)).toBe(true); // the far edge has swung away
    expect(near(px(38, 50), BLACK)).toBe(true); // nothing behind the hinge
  });

  test("without a hinge, it turns about its middle as it always did", async () => {
    const px = await draw(door({ turn: 60 }));
    expect(near(px(42, 50), BLACK)).toBe(true);
    expect(near(px(100, 50), WHITE, 40) || near(px(100, 50), RED, 40)).toBe(true);
  });

  test("a swing past 90 degrees shows the far side, on the hinge's other side", async () => {
    const px = await draw(door({ turn: 120, transformOrigin: [1, 0.5] }));
    expect(near(px(170, 50), BLACK)).toBe(false); // swung out past the hinge at x=160
  });

  test("children of one perspective share a vanishing point: a turned card leans toward it", async () => {
    // The same turn, with the vanishing point far to the left, then far to the right.
    const scene = (o: number) => <div style={{ position: "absolute", inset: 0, perspective: 200, perspectiveOrigin: [o, 0.5] }}>{door({ turn: 50, transformOrigin: [0, 0.5] })}</div>;
    const edge = (px: (x: number, y: number) => ReadonlyArray<number>) => Array.from({ length: 200 }, (_, x) => x).filter((x) => (px(x, 50)[0] ?? 0) > 100).at(-1) ?? 0;
    expect(edge(await draw(scene(0)))).not.toBe(edge(await draw(scene(1))));
  });

  test("perspective only reaches direct children", async () => {
    const lone = await draw(door({ turn: 50, transformOrigin: [0, 0.5] }));
    const wrapped = await draw(<div style={{ position: "absolute", inset: 0, perspective: 100 }}><div style={{ position: "absolute", inset: 0 }}>{door({ turn: 50, transformOrigin: [0, 0.5] })}</div></div>);
    const probes: ReadonlyArray<readonly [number, number]> = [[50, 50], [90, 50], [110, 30]];
    for (const [x, y] of probes) expect(wrapped(x, y)).toEqual(lone(x, y));
  });

  test("a shorter camera distance is more dramatic", async () => {
    const at = (depth: number) => draw(<div style={{ position: "absolute", inset: 0, perspective: depth, perspectiveOrigin: [0.5, 0.5] }}>{door({ turn: -40, transformOrigin: [0, 0.5] })}</div>);
    // Turned toward the camera, its far edge grows past its own height when the camera is close.
    const tall = (px: (x: number, y: number) => ReadonlyArray<number>) => Array.from({ length: 100 }, (_, y) => y).filter((y) => (px(135, y)[0] ?? 0) > 100).length;
    expect(tall(await at(120))).toBeGreaterThan(tall(await at(4000)));
  });

  test("corners matching its own box change nothing", async () => {
    const plain = await draw(<div style={{ position: "absolute", left: 40, top: 20, width: 120, height: 60 }}>{card}</div>);
    const mapped = await draw(<div style={{ position: "absolute", left: 0, top: 0, width: 120, height: 60 }} corners={[[40, 20], [160, 20], [160, 80], [40, 80]]}>{card}</div>);
    const probes: ReadonlyArray<readonly [number, number]> = [[60, 50], [140, 50], [20, 50], [100, 10]];
    for (const [x, y] of probes) expect(near(mapped(x, y), plain(x, y), 2)).toBe(true);
  });

  test("corners land where they say, keeping left on the left", async () => {
    const px = await draw(<div style={{ position: "absolute", left: 0, top: 0, width: 100, height: 100 }} corners={[[20, 10], [180, 30], [180, 70], [20, 90]]}>{card}</div>);
    expect(near(px(40, 50), WHITE, 3)).toBe(true);
    expect(near(px(150, 50), RED, 3)).toBe(true);
    expect(near(px(170, 15), BLACK, 3)).toBe(true); // outside the narrowing right edge
    expect(near(px(25, 15), WHITE, 3)).toBe(true);
  });

  test("swapped corners mirror it", async () => {
    const px = await draw(<div style={{ position: "absolute", left: 0, top: 0, width: 100, height: 100 }} corners={[[180, 10], [20, 10], [20, 90], [180, 90]]}>{card}</div>);
    expect(near(px(150, 50), WHITE, 3)).toBe(true);
    expect(near(px(40, 50), RED, 3)).toBe(true);
  });

  test("where layout put the element doesn't matter", async () => {
    const q: Corners = [[20, 10], [180, 30], [180, 70], [20, 90]];
    const here = await draw(<div style={{ position: "absolute", left: 0, top: 0, width: 100, height: 100 }} corners={q}>{card}</div>);
    const far = await draw(<div style={{ position: "absolute", left: 5000, top: 3000, width: 100, height: 100 }} corners={q}>{card}</div>);
    expect(far(40, 50)).toEqual(here(40, 50));
    expect(far(150, 50)).toEqual(here(150, 50));
  });

  test("corners are in the parent's coordinates, so they move with it", async () => {
    const px = await draw(<div style={{ position: "absolute", inset: 0, x: 50 }}><div style={{ position: "absolute", left: 0, top: 0, width: 50, height: 50, background: "#ffffff" }} corners={[[0, 0], [50, 0], [50, 50], [0, 50]]} /></div>);
    expect(near(px(75, 25), WHITE, 3)).toBe(true);
    expect(near(px(25, 25), BLACK, 3)).toBe(true);
  });

  test("a collapsed shape draws nothing and doesn't fail", async () => {
    const px = await draw(<div style={{ position: "absolute", left: 0, top: 0, width: 100, height: 100, background: "#ffffff" }} corners={[[10, 10], [10, 10], [10, 10], [10, 10]]} />);
    expect(near(px(10, 10), BLACK)).toBe(true);
    expect(near(px(100, 50), BLACK)).toBe(true);
  });

  test("wrong props say what to write", async () => {
    await expect(draw(jsx("div", { corners: [[0, 0], [1, 1]] }))).rejects.toThrow(/corners: expected four \[x, y\] points/);
    await expect(draw(jsx("div", { style: { turn: 10 }, corners: [[0, 0], [1, 0], [1, 1], [0, 1]] }))).rejects.toThrow(/remove turn and tilt/);
    await expect(draw(jsx("div", { style: { perspective: 0 } }))).rejects.toThrow(/perspective: expected a camera distance above 0/);
    await expect(draw(jsx("div", { style: { perspectiveOrigin: "center" } }))).rejects.toThrow(/perspectiveOrigin: expected \[x, y\]/);
  });
});

describe("MotionBlur", () => {
  // A 40 px bar moving right at 30 px per frame.
  const Bar = () => <div style={{ position: "absolute", left: now().frame * 30, top: 20, width: 40, height: 60, background: "#ffffff" }} />;
  const row = (px: (x: number, y: number) => ReadonlyArray<number>) => Array.from({ length: 200 }, (_, x) => px(x, 50)[0] ?? 0);
  const soft = (values: ReadonlyArray<number>) => values.filter((v) => v > 12 && v < 243).length;

  test("a moving thing smears along its path", async () => {
    const sharp = row(await draw(<div style={{ position: "absolute", inset: 0 }}><Bar /></div>, 2));
    const blurred = row(await draw(<MotionBlur render={Bar} shutter={180} samples={16} />, 2));
    expect(soft(sharp)).toBe(0);
    expect(soft(blurred)).toBeGreaterThan(20);
  });

  test("the smear is centered on the frame and spans the shutter", async () => {
    // 30 px per frame with a half-frame shutter: 15 px of travel, so a ramp 15 px wide at each edge.
    const v = row(await draw(<MotionBlur render={Bar} shutter={180} samples={32} />, 2));
    expect(v[60 - 8] ?? 0).toBeLessThan(10); // before the ramp
    expect(Math.abs((v[60] ?? 0) - 128)).toBeLessThan(14); // halfway up it, where the bar's edge is on the frame
    expect(v[60 + 8] ?? 0).toBeGreaterThan(245); // past the ramp
    expect(Math.abs((v[100] ?? 0) - 128)).toBeLessThan(14); // the trailing edge, halfway down
  });

  test("a wider shutter smears further", async () => {
    const narrow = soft(row(await draw(<MotionBlur render={Bar} shutter={90} samples={32} />, 2)));
    const wide = soft(row(await draw(<MotionBlur render={Bar} shutter={360} samples={32} />, 2)));
    expect(wide).toBeGreaterThan(narrow * 1.5);
  });

  test("still things stay exactly as they are", async () => {
    const still = () => <div style={{ position: "absolute", left: 50, top: 20, width: 100, height: 60, background: "#ff8040" }} />;
    const plain = await draw(<div style={{ position: "absolute", inset: 0 }}>{still()}</div>, 2);
    const blurred = await draw(<MotionBlur render={still} />, 2);
    for (let x = 0; x < 200; x += 7) expect(near(blurred(x, 50), plain(x, 50), 1)).toBe(true);
  });

  test("a shutter of zero draws the frame's own moment", async () => {
    expect(row(await draw(<MotionBlur render={Bar} shutter={0} samples={4} />, 2))).toEqual(row(await draw(<div style={{ position: "absolute", inset: 0 }}><Bar /></div>, 2)));
  });

  test("a trail over a picture lets the picture through", async () => {
    const px = await draw(<div style={{ position: "absolute", inset: 0, background: "#ff0000" }}><MotionBlur render={Bar} shutter={180} samples={32} /></div>, 2);
    const [r = 0, g = 0] = px(60, 50);
    expect(r).toBe(255); // red stays, the white adds green and blue only
    expect(Math.abs(g - 128)).toBeLessThan(14);
  });

  test("blur, blend and masks all work inside", async () => {
    const px = await draw(<MotionBlur samples={4} render={() => (
      <Mask by={<div style={{ position: "absolute", inset: 0, background: "#000000", blur: 1 }} />}>
        <div style={{ background: "#808080", x: now().frame }} />
      </Mask>
    )} />, 2);
    expect(near(px(100, 50), [128, 128, 128], 3)).toBe(true);
  });

  test("frames are repeatable, however often they are drawn", async () => {
    const a = row(await draw(<MotionBlur render={Bar} samples={12} />, 3));
    const b = row(await draw(<MotionBlur render={Bar} samples={12} />, 3));
    expect(a).toEqual(b);
  });

  test("the sounds inside play once, not once per sample", () => {
    const typing = () => <Typing at={0} cps={30} keys>Hello</Typing>;
    const env = { ...evalEnv, soundWindow: 90 };
    const plain = evaluate([typing()], 0, env).controls.sounds;
    const blurred = evaluate([<MotionBlur samples={8} render={typing} />], 0, env).controls.sounds;
    expect(plain.length).toBeGreaterThan(0);
    expect(blurred).toEqual(plain);
  });

  test("what doesn't belong inside says so", async () => {
    await expect(draw(<MotionBlur render={() => <Camera />} />)).rejects.toThrow(/<Camera> can't go inside <MotionBlur>/);
    await expect(draw(<MotionBlur render={() => <Pointer from={[0, 0]} />} />)).rejects.toThrow(/<Pointer> can't go inside <MotionBlur>/);
  });

  test("morph keys inside are ignored rather than repeated", () => {
    const { root } = evaluate([<MotionBlur samples={3} render={() => <div morph="same" />} />], 0, evalEnv);
    const keys: Array<string> = [];
    const walk = (b: Box) => { if (b.morph) keys.push(b.morph); if (b.content.kind === "boxes") b.content.children.forEach(walk); };
    walk(root);
    expect(keys).toEqual([]);
  });

  test("bad settings say what to write", async () => {
    await expect(draw(<MotionBlur render={Bar} samples={1} />)).rejects.toThrow(/samples: expected a whole number from 2 to 64/);
    await expect(draw(<MotionBlur render={Bar} samples={2.5} />)).rejects.toThrow(/samples: expected a whole number from 2 to 64/);
    await expect(draw(<MotionBlur render={Bar} shutter={-1} />)).rejects.toThrow(/shutter: expected 0 to 720 degrees/);
  });
});

describe("shadows", () => {
  const box = (boxShadow: string) => jsx("div", { style: { position: "absolute", left: 50, top: 25, width: 100, height: 50, background: "#ffffff", boxShadow } });

  test("an outer shadow is unchanged by all this", async () => {
    const px = await draw(box("0 0 0 10px #ff0000"));
    expect(near(px(45, 50), [255, 0, 0])).toBe(true);
    expect(near(px(100, 50), WHITE)).toBe(true);
  });

  test("an inset shadow stays inside the box", async () => {
    const px = await draw(box("inset 0 0 0 10px #ff0000"));
    expect(near(px(55, 50), [255, 0, 0])).toBe(true); // inside, in the shadow's band
    expect(near(px(100, 50), WHITE)).toBe(true); // the middle is untouched
    expect(near(px(45, 50), BLACK)).toBe(true); // nothing outside
  });

  test("offset moves it, leaving the far side clean", async () => {
    const px = await draw(box("inset 10px 0 0 #ff0000"));
    expect(near(px(55, 50), [255, 0, 0])).toBe(true);
    expect(near(px(145, 50), WHITE)).toBe(true);
  });

  test("blur softens it", async () => {
    const px = await draw(box("inset 12px 0 12px #000000"));
    const at = (x: number) => px(x, 50)[0] ?? 0;
    expect(at(52)).toBeLessThan(at(70));
    expect(at(70)).toBeLessThan(at(100) + 1);
    expect(near(px(145, 50), WHITE, 3)).toBe(true);
  });

  test("it follows rounded corners", async () => {
    const px = await draw(jsx("div", { style: { position: "absolute", left: 50, top: 25, width: 100, height: 50, background: "#ffffff", borderRadius: 25, boxShadow: "inset 0 0 0 6px #ff0000" } }));
    expect(near(px(100, 28), [255, 0, 0])).toBe(true);
    expect(near(px(52, 27), BLACK)).toBe(true); // the corner is cut away
    expect(near(px(100, 50), WHITE)).toBe(true);
  });

  test("inset and outer shadows mix in one list", async () => {
    const px = await draw(box("0 0 0 6px #00ff00, inset 0 0 0 6px #ff0000"));
    expect(near(px(47, 50), [0, 255, 0])).toBe(true);
    expect(near(px(53, 50), [255, 0, 0])).toBe(true);
  });

  const words = (style: Record<string, unknown>) => jsx("div", { style: { position: "absolute", left: 20, top: 0, fontFamily: inter, fontSize: 80, fontWeight: 900, lineHeight: 1, color: "#ffffff", whiteSpace: "nowrap", ...style }, children: "I" });
  const lit = (px: (x: number, y: number) => ReadonlyArray<number>, channel: number) => Array.from({ length: 200 }, (_, x) => px(x, 40)[channel] ?? 0).filter((v) => v > 120).length;

  test("a text shadow shows beside the glyphs, under them", async () => {
    const plain = await draw(words({}));
    const px = await draw(words({ textShadow: "14px 0 0 #ff0000" }));
    expect(lit(px, 0)).toBeGreaterThan(lit(plain, 0));
    // Green stays only in the glyph itself: the shadow is red, and it is below.
    expect(lit(px, 1)).toBe(lit(plain, 1));
  });

  test("a blurred text shadow spreads, and an unblurred one doesn't", async () => {
    const sharp = await draw(words({ textShadow: "0 0 0 #ff0000", color: "rgba(0,0,0,0)" }));
    const soft = await draw(words({ textShadow: "0 0 16px #ff0000", color: "rgba(0,0,0,0)" }));
    const spread = (px: (x: number, y: number) => ReadonlyArray<number>) => Array.from({ length: 200 }, (_, x) => px(x, 40)[0] ?? 0).filter((v) => v > 6).length;
    expect(spread(soft)).toBeGreaterThan(spread(sharp));
  });

  test("text shadow is inherited by what's inside", async () => {
    const px = await draw(<div style={{ position: "absolute", inset: 0, textShadow: "14px 0 0 #ff0000" }}>{words({})}</div>);
    const plain = await draw(words({}));
    expect(lit(px, 0)).toBeGreaterThan(lit(plain, 0));
  });

  test("inset on a text shadow says so", async () => {
    await expect(draw(words({ textShadow: "inset 0 0 1px #000" }))).rejects.toThrow(/textShadow: inset is for boxShadow/);
  });
});

describe("italics and font axes", () => {
  const roman = font("axes-roman.ttf", { name: "axes-roman", italic: "axes-italic.ttf" });
  const library = () => {
    const l = fontLibrary();
    l.add(roman, parseFont(frauncesBytes));
    if (roman.italic) l.add(roman.italic, parseFont(interBytes)); // two families, so the shapes can't match by accident
    return l;
  };
  const shapes = async (markup: Child): Promise<ReadonlyArray<number>> => {
    const film = <Film width={W} height={H} fps={30} background="#000000"><Track><Clip duration={10}>{markup}</Clip></Track></Film>;
    const renderer = await FilmRenderer.create(planFilm(film), { ...assets(), fonts: library() });
    renderer.render(0);
    return [...renderer.rgba8()];
  };
  const sample = (style: Record<string, unknown>, tag = "div") => jsx("div", { style: { fontFamily: roman, fontSize: 50, color: "#ffffff" }, children: jsx(tag, { style: { display: "block", ...style }, children: "Rag" }) });

  test("a font declares its italic as a second asset, attached to it", () => {
    expect(roman.italic?.name).toBe("axes-roman-italic");
    expect(roman.italic?.source).toBe("axes-italic.ttf");
    expect(isFontAsset(roman.italic)).toBe(true);
  });

  test("fontStyle italic draws the italic file", async () => {
    expect(await shapes(sample({ fontStyle: "italic" }))).not.toEqual(await shapes(sample({})));
  });

  test("fontStyle normal undoes an inherited italic", async () => {
    const inherited = jsx("div", { style: { fontFamily: roman, fontSize: 50, color: "#ffffff", fontStyle: "italic" }, children: jsx("div", { style: { fontStyle: "normal" }, children: "Rag" }) });
    expect(await shapes(inherited)).toEqual(await shapes(sample({})));
  });

  test("<em> uses the italic when there is one, and stays upright when there isn't", async () => {
    const em = (family: FontAsset) => <div style={{ fontFamily: family, fontSize: 50, color: "#ffffff" }}><em>Rag</em></div>;
    const upright = (family: FontAsset) => <div style={{ fontFamily: family, fontSize: 50, color: "#ffffff" }}>Rag</div>;
    expect(await shapes(em(roman))).not.toEqual(await shapes(upright(roman)));
    expect(await shapes(em(inter))).toEqual(await shapes(upright(inter)));
  });

  test("a span can have its own style in a line", async () => {
    const line = (style: Record<string, unknown>) => jsx("div", { style: { fontFamily: roman, fontSize: 50, color: "#ffffff" }, children: jsx("span", { style, children: "Rag" }) });
    expect(await shapes(line({ fontStyle: "italic" }))).not.toEqual(await shapes(line({})));
  });

  test("italic without an italic file says how to declare one", async () => {
    await expect(draw(<div style={{ fontFamily: inter, fontStyle: "italic" }}>Hi</div>)).rejects.toThrow(/has no italic file/);
  });

  test("fontAxes moves a variable font's own axes", async () => {
    expect(await shapes(sample({ fontAxes: { SOFT: 100 } }))).not.toEqual(await shapes(sample({ fontAxes: { SOFT: 0 } })));
    expect(await shapes(sample({ fontAxes: { WONK: 1 } }))).toEqual(await shapes(sample({ fontAxes: { WONK: 1 } })));
  });

  test("fontAxes merge with what they inherit", async () => {
    const nested = jsx("div", { style: { fontFamily: roman, fontSize: 50, color: "#ffffff", fontAxes: { SOFT: 100 } }, children: jsx("div", { style: { fontAxes: { WONK: 1 } }, children: "Rag" }) });
    expect(await shapes(nested)).toEqual(await shapes(sample({ fontAxes: { SOFT: 100, WONK: 1 } })));
  });

  test("a child with another family starts without the axes it inherited", async () => {
    // Inter has no SOFT axis: only asking for it directly is a mistake.
    const nested = jsx("div", { style: { fontFamily: roman, fontSize: 50, color: "#ffffff", fontAxes: { SOFT: 100 } }, children: jsx("div", { style: { fontFamily: inter }, children: "Rag" }) });
    expect(await shapes(nested)).toEqual(await shapes(<div style={{ fontFamily: inter, fontSize: 50, color: "#ffffff" }}>Rag</div>));
    const direct = jsx("div", { style: { fontFamily: roman, fontSize: 50, fontAxes: { SOFT: 100 } }, children: jsx("div", { style: { fontFamily: inter, fontAxes: { SOFT: 1 } }, children: "Rag" }) });
    await expect(shapes(direct)).rejects.toThrow(/has no axis "SOFT"/);
  });

  test("fontAxes can set opsz, which otherwise follows the size", async () => {
    expect(await shapes(sample({ fontAxes: { opsz: 9 } }))).not.toEqual(await shapes(sample({})));
  });

  test("an axis the font doesn't have is named, with the ones it does", async () => {
    await expect(shapes(sample({ fontAxes: { NOPE: 1 } }))).rejects.toThrow(/has no axis "NOPE"; it has/);
  });

  test("a bad axis value says what to write", async () => {
    await expect(shapes(sample({ fontAxes: { SOFT: "soft" } }))).rejects.toThrow(/fontAxes: SOFT must be a number/);
    await expect(shapes(sample({ fontAxes: 3 }))).rejects.toThrow(/fontAxes: expected axis tags/);
  });
});

describe("blend on a clip", () => {
  const rendered = async (film: Node) => {
    const renderer = await FilmRenderer.create(planFilm(film), assets());
    renderer.render(0);
    const rgba = renderer.rgba8();
    return (x: number, y: number) => [...rgba.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
  };
  const page = (color: string): Child => <div style={{ position: "absolute", inset: 0, background: color }} />;
  const stacked = (props: { readonly blend?: BlendMode; readonly opacity?: number }) => (
    <Film width={W} height={H} fps={30} background="#000000">
      <Track><Clip duration={30}>{page("#808080")}</Clip></Track>
      <Track><Clip duration={30} {...props}>{page("#808080")}</Clip></Track>
    </Film>
  );

  test("combines with the tracks under it", async () => {
    expect(near((await rendered(stacked({ blend: "multiply" })))(100, 50), [64, 64, 64], 2)).toBe(true);
    expect(near((await rendered(stacked({ blend: "screen" })))(100, 50), [192, 192, 192], 2)).toBe(true);
  });

  test("normal is the default", async () => {
    expect((await rendered(stacked({})))(100, 50)).toEqual((await rendered(stacked({ blend: "normal" })))(100, 50));
  });

  test("works with the clip's opacity", async () => {
    expect(near((await rendered(stacked({ blend: "multiply", opacity: 0.5 })))(100, 50), [96, 96, 96], 3)).toBe(true);
  });
});

describe("Transition.Dissolve", () => {
  const RED = "#ff0000", BLUE = "#0000ff";
  const page = (color: string): Child => <div style={{ position: "absolute", inset: 0, background: color }} />;
  const film = (transition: Node) => (
    <Film width={W} height={H} fps={30} background="#000000">
      <Track>
        <Clip duration={10}>{page(RED)}</Clip>
        {transition}
        <Clip duration={30}>{page(BLUE)}</Clip>
      </Track>
    </Film>
  );
  const shares = async (transition: Node, frame: number) => {
    const renderer = await FilmRenderer.create(planFilm(film(transition)), assets());
    renderer.render(frame);
    const rgba = renderer.rgba8();
    let red = 0, blue = 0;
    for (let i = 0; i < rgba.length; i += 4) { if ((rgba[i] ?? 0) > 200) red++; if ((rgba[i + 2] ?? 0) > 200) blue++; }
    return { red: red / (W * H), blue: blue / (W * H), rgba: [...rgba] };
  };

  test("starts all outgoing, ends all incoming", async () => {
    const t = <Transition.Dissolve frames={20} ease="linear" />;
    expect((await shares(t, 10)).red).toBeGreaterThan(0.99);
    expect((await shares(t, 30)).blue).toBeGreaterThan(0.99);
  });

  test("midway both show, in a pattern rather than an even blend", async () => {
    const mid = await shares(<Transition.Dissolve frames={20} ease="linear" size={40} />, 20);
    expect(mid.red).toBeGreaterThan(0.15);
    expect(mid.blue).toBeGreaterThan(0.15);
  });

  test("the incoming clip gains ground steadily", async () => {
    const t = <Transition.Dissolve frames={20} ease="linear" size={40} />;
    const a = await shares(t, 14), b = await shares(t, 20), c = await shares(t, 26);
    expect(a.blue).toBeLessThan(b.blue);
    expect(b.blue).toBeLessThan(c.blue);
  });

  test("the two patterns differ, and neither changes between runs", async () => {
    const cloud = await shares(<Transition.Dissolve frames={20} ease="linear" noise="cloud" />, 20);
    const ridged = await shares(<Transition.Dissolve frames={20} ease="linear" noise="ridged" />, 20);
    expect(cloud.rgba).not.toEqual(ridged.rgba);
    expect((await shares(<Transition.Dissolve frames={20} ease="linear" noise="ridged" />, 20)).rgba).toEqual(ridged.rgba);
  });

  test("an edge lights the front in its color, and only midway", async () => {
    const lit = (r: { readonly rgba: ReadonlyArray<number> }) => { let n = 0; for (let i = 1; i < r.rgba.length; i += 4) if ((r.rgba[i] ?? 0) > 120) n++; return n; };
    const t = <Transition.Dissolve frames={20} ease="linear" edge="#00ff00" size={40} />;
    expect(lit(await shares(t, 20))).toBeGreaterThan(100);
    expect(lit(await shares(<Transition.Dissolve frames={20} ease="linear" size={40} />, 20))).toBe(0);
    expect(lit(await shares(t, 30))).toBe(0);
  });

  test("bad settings say what to write", async () => {
    expect(() => planFilm(film(<Transition.Dissolve size={0} />))).toThrow(/pattern's size must be above 0/);
    expect(() => planFilm(film(<Transition.Dissolve edge="glowy" />))).toThrow(/edge "glowy"; it must be a color/);
  });
});
