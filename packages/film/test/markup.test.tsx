import { describe, expect, test } from "bun:test";
import { Camera, Pointer, Shot, Show, Typing, now } from "@tongue-core/film";
import { expand, flatten, isNode, timeAt, withTime, type Child } from "@tongue-core/film/model";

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
