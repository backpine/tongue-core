import { describe, expect, test } from "bun:test";
import { parseBackground, parseBoxValues, parseColor, parseShadows, parseTracks } from "../src/style/parse.ts";
import { box, byId, inter, lay } from "./helpers.ts";

describe("style parsing", () => {
  test("colors come from the one color reader", () => {
    expect(parseColor("#fff")).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(parseColor("rgba(0, 0, 0, .5)").a).toBe(0.5);
    expect(parseColor("#ff000080").a).toBeCloseTo(128 / 255);
    expect(() => parseColor("teal")).toThrow("is not a color");
  });
  test("gradients, shadows, box values, grid tracks", () => {
    const [layer] = parseBackground("linear-gradient(90deg, #000 0%, #fff 100%)");
    expect(layer?.kind).toBe("linear");
    const radial = parseBackground("radial-gradient(circle at 50% 30%, #111 0%, #222 60%, #333 100%)")[0];
    expect(radial?.kind === "radial" ? radial.at : null).toEqual([0.5, 0.3]);
    expect(parseShadows("0 20px 60px rgba(0,0,0,0.4), 0 0 0 1px #fff").length).toBe(2);
    expect(parseBoxValues("12px 24px", false, "padding").map((d) => (d.kind === "px" ? d.v : -1))).toEqual([12, 24, 12, 24]);
    expect(parseTracks("120px repeat(2, 1fr) auto").map((t) => t.kind)).toEqual(["px", "fr", "fr", "auto"]);
  });
});

describe("layout", () => {
  test("flex row: grow shares space, gap and padding apply", () => {
    const root = lay(
      <div style={{ width: 1000, height: 200, display: "flex", gap: 20, padding: 10 }}>
        <div id="a" style={{ width: 100 }} />
        <div id="b" style={{ flex: 1 }} />
        <div id="c" style={{ flex: 2 }} />
      </div>,
    );
    expect(box(byId(root, "a"))).toEqual([10, 10, 100, 180]);
    // Border-box: 1000 − 2×10 padding − 100 − 2×20 gaps = 840 to share 1:2.
    expect(box(byId(root, "b"))).toEqual([130, 10, 280, 180]);
    expect(box(byId(root, "c"))).toEqual([430, 10, 560, 180]);
  });
  test("flex column with centering", () => {
    const root = lay(<div style={{ width: 600, height: 400, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}><div id="x" style={{ width: 200, height: 100 }} /></div>);
    expect(box(byId(root, "x"))).toEqual([200, 150, 200, 100]);
  });
  test("grid fr tracks and spans", () => {
    const root = lay(
      <div style={{ width: 920, display: "grid", gridTemplateColumns: "200px 1fr 1fr", columnGap: 10, rowGap: 10 }}>
        <div id="g1" style={{ height: 50 }} /><div id="g2" style={{ height: 50 }} /><div id="g3" style={{ height: 50 }} />
        <div id="g4" style={{ height: 30, gridColumn: "span 2" }} />
      </div>,
    );
    expect(box(byId(root, "g2"))).toEqual([210, 0, 350, 50]);
    expect(box(byId(root, "g4"))).toEqual([0, 60, 560, 30]);
  });
  test("absolute positioning against the parent", () => {
    const root = lay(<div style={{ position: "relative", width: 500, height: 300 }}><div id="abs" style={{ position: "absolute", right: 20, bottom: 10, width: 100, height: 50 }} /></div>);
    expect(box(byId(root, "abs"))).toEqual([380, 240, 100, 50]);
  });
  test("text wraps at spaces and centers in a flex box", () => {
    const root = lay(
      <div style={{ fontFamily: inter, fontSize: 20, lineHeight: 1.5 }}>
        <div id="p" style={{ width: 200 }}>the quick brown fox jumps over the lazy dog</div>
        <div id="btn" style={{ width: 200, height: 60, display: "flex", alignItems: "center", justifyContent: "center" }}>Go</div>
      </div>,
    );
    const p = byId(root, "p");
    expect(p?.text?.paragraph.lineCount).toBeGreaterThan(1);
    expect(p?.h).toBeCloseTo((p?.text?.paragraph.lineCount ?? 0) * 30);
    const btn = byId(root, "btn");
    expect(btn?.text && btn ? btn.text.y - btn.y : 0).toBeCloseTo(15); // (60 − 30) / 2
  });
});
