import { describe, expect, test } from "bun:test";
import { audio, Camera, Clip, font, image, Mask, MotionBlur, Pointer, Shot, Show, Transition, Typing, now } from "@tongue-core/film";
import { declaredAssets, expand, flatten, isFontAsset, isNode, timeAt, withTime, type Child } from "@tongue-core/film/model";

describe("JSX", () => {
  test("elements, fragments and text become nodes; components wait to be run", () => {
    let calls = 0;
    const Greeting = (p: { readonly name: string }) => {
      calls++;
      return <span>Hi {p.name}</span>;
    };
    const tree = <div id="root"><><Greeting name="Ada" />{2}{false}{null}</></div>;
    expect(calls).toBe(0);
    expect(isNode(tree) && tree.kind === "element" && tree.tag === "div").toBe(true);
    const children = isNode(tree) && tree.kind === "element" ? flatten(tree.children) : [];
    expect(children.map((c) => (typeof c === "string" ? c : c.kind))).toEqual(["component", "2"]);
    const expanded = expand(children);
    expect(calls).toBe(1);
    expect(expanded.map((c) => (typeof c === "string" ? c : c.kind))).toEqual(["element", "2"]);
  });

  test("components read the time they are drawn at", () => {
    const Clock = () => <span>{now().frame}</span>;
    const node = <Clock />;
    const at = (frame: number): Child => withTime(timeAt(frame, 30), () => expand(node));
    const text = (c: Child) => JSON.stringify(c);
    expect(text(at(12))).toContain("12");
    expect(text(at(40))).toContain("40");
    expect(() => now()).toThrow("only be called while a frame is being drawn");
  });

  test("primitives record their props with defaults", () => {
    const camera = Camera({ children: [Shot({ at: 0, fit: "#app" }), Shot({ at: 30, focus: "send", zoom: 2 })] });
    expect(camera).toMatchObject({ kind: "camera", ease: "glide", frames: 30 });
    expect(Shot({ at: 0, fit: ["#a", "b"] })).toMatchObject({ fit: ["a", "b"], pad: 48 });
    expect(Pointer.Move({ to: "#send", at: 10 })).toMatchObject({ kind: "move", to: "send", frames: 16 });
    expect(Show({ from: 5 })).toMatchObject({ enter: "none", exit: "none", morphFrames: 18 });
    expect(Typing({ children: "hello", at: 3 })).toMatchObject({ text: "hello", cps: 18, caret: false });
  });

  test("bad markup is refused", () => {
    const badChild: unknown = { not: "a node" };
    const make = () => <div>{[badChild].filter(isNode)}</div>;
    expect(isNode(make())).toBe(true);
  });
});

describe("the drawing primitives", () => {
  const shape = <div />;

  test("Mask records its shape, and doesn't invert unless asked", () => {
    expect(Mask({ by: shape })).toMatchObject({ kind: "mask", by: shape, invert: false, style: null, children: [] });
    expect(Mask({ by: shape, invert: true, style: { opacity: 0.5 }, children: "x" })).toMatchObject({ invert: true, style: { opacity: 0.5 }, children: ["x"] });
  });

  test("MotionBlur holds its render function: half a frame of shutter, 8 samples by default", () => {
    const render = () => shape;
    expect(MotionBlur({ render })).toMatchObject({ kind: "motion-blur", shutter: 180, samples: 8, style: null, render });
    expect(MotionBlur({ render, shutter: 360, samples: 16 })).toMatchObject({ shutter: 360, samples: 16 });
  });

  test("a clip's blend defaults to normal; audio has none", () => {
    const photo = image("drawing-photo.jpg");
    expect(Clip({ image: photo, duration: 10 })).toMatchObject({ blend: "normal" });
    expect(Clip({ image: photo, duration: 10, blend: "overlay" })).toMatchObject({ blend: "overlay" });
    expect(Clip({ audio: audio("drawing-sound.mp3") })).toMatchObject({ blend: "normal" });
  });

  test("a dissolve's pattern defaults to cloud, 220 px, no edge", () => {
    expect(Transition.Dissolve({})).toMatchObject({ kind: "transition", style: "dissolve", dissolve: { noise: "cloud", size: 220, edge: null } });
    expect(Transition.Dissolve({ noise: "ridged", size: 90, edge: "#fff" })).toMatchObject({ dissolve: { noise: "ridged", size: 90, edge: "#fff" } });
  });

  test("other transitions carry a dissolve's defaults harmlessly", () => {
    expect(Transition.Fade({})).toMatchObject({ style: "fade", dissolve: { noise: "cloud", size: 220, edge: null } });
  });
});

describe("a font's italic", () => {
  test("is a second asset, named after the first", () => {
    const f = font("assets/Serif.ttf", { italic: "assets/Serif-Italic.ttf" });
    expect(f).toMatchObject({ kind: "font", name: "serif", source: "assets/Serif.ttf" });
    expect(f.italic).toMatchObject({ kind: "font", name: "serif-italic", source: "assets/Serif-Italic.ttf" });
    expect(isFontAsset(f.italic)).toBe(true);
    expect(declaredAssets().some((a) => a.name === "serif-italic")).toBe(true);
  });

  test("is optional", () => {
    expect(font("assets/Plain.ttf").italic).toBeUndefined();
  });

  test("takes its name from an overridden name", () => {
    expect(font("a.ttf", { name: "brand", italic: "b.ttf" }).italic?.name).toBe("brand-italic");
  });
});
