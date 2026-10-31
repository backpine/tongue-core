import { describe, expect, test } from "bun:test";
import { parseBackground, parseBoxValues, parseColor, parseShadows, parseTracks } from "../src/style/parse.ts";
import type { Style } from "@tongue-core/film";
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
  // Every expected box here is what Chrome draws; tools/ui-bench/flex-check.ts compares many more.
  describe("flexWrap", () => {
    const chip = (id: string, width: number, height = 40) => <div id={id} style={{ width, height, flexShrink: 0 }} />;

    test("an item that won't fit starts a new line, and the box grows to hold the lines", () => {
      const root = lay(
        <div id="p" style={{ width: 500, display: "flex", flexWrap: "wrap", rowGap: 6, columnGap: 20, padding: 10 }}>
          {chip("a", 230)}{chip("b", 230)}{chip("c", 230)}
        </div>,
      );
      expect(box(byId(root, "a"))).toEqual([10, 10, 230, 40]);
      expect(box(byId(root, "b"))).toEqual([260, 10, 230, 40]);
      expect(box(byId(root, "c"))).toEqual([10, 56, 230, 40]);
      expect(box(byId(root, "p"))).toEqual([0, 0, 500, 106]);
    });
    test("an exact fit stays on the line; nowrap, the default, never breaks", () => {
      const fits = lay(<div style={{ width: 500, display: "flex", flexWrap: "wrap" }}>{chip("a", 250)}{chip("b", 250)}</div>);
      expect(box(byId(fits, "b"))).toEqual([250, 0, 250, 40]);
      const nowrap = lay(<div style={{ width: 500, display: "flex" }}>{chip("a", 400)}{chip("b", 400)}</div>);
      expect(box(byId(nowrap, "b"))).toEqual([400, 0, 400, 40]);
    });
    test("an item wider than the line has a line to itself", () => {
      const root = lay(<div style={{ width: 500, display: "flex", flexWrap: "wrap" }}>{chip("a", 100)}{chip("b", 700)}{chip("c", 100)}</div>);
      expect(box(byId(root, "b"))).toEqual([0, 40, 700, 40]);
      expect(box(byId(root, "c"))).toEqual([0, 80, 100, 40]);
    });
    test("grow and justifyContent work line by line", () => {
      const grown = lay(
        <div style={{ width: 500, display: "flex", flexWrap: "wrap" }}>
          <div id="a" style={{ width: 200, height: 40, flexGrow: 1 }} /><div id="b" style={{ width: 200, height: 40, flexGrow: 3 }} /><div id="c" style={{ width: 300, height: 40, flexGrow: 1 }} />
        </div>,
      );
      expect(box(byId(grown, "b"))).toEqual([225, 0, 275, 40]);
      expect(box(byId(grown, "c"))).toEqual([0, 40, 500, 40]);
      const centered = lay(<div style={{ width: 500, display: "flex", flexWrap: "wrap", justifyContent: "center" }}>{chip("a", 200)}{chip("b", 200)}{chip("c", 300)}</div>);
      expect(box(byId(centered, "a"))).toEqual([50, 0, 200, 40]);
      expect(box(byId(centered, "c"))).toEqual([100, 40, 300, 40]);
    });
    test("each line is as tall as its tallest item, and aligns within itself", () => {
      const root = lay(
        <div style={{ width: 500, display: "flex", flexWrap: "wrap", alignItems: "center" }}>
          {chip("a", 200, 20)}{chip("b", 200, 80)}{chip("c", 300, 50)}{chip("d", 300, 10)}
        </div>,
      );
      expect(box(byId(root, "a"))).toEqual([0, 30, 200, 20]);
      expect(box(byId(root, "c"))).toEqual([0, 80, 300, 50]);
      expect(box(byId(root, "d"))).toEqual([0, 130, 300, 10]);
    });
    test("lines share a definite height, and stretched items fill their line", () => {
      const root = lay(
        <div style={{ width: 500, height: 300, display: "flex", flexWrap: "wrap", rowGap: 20 }}>
          <div id="a" style={{ width: 300 }} />{chip("b", 300, 50)}{chip("c", 300, 50)}
        </div>,
      );
      // 300 − 2 × 20 gaps − the lines' 0 + 50 + 50 leaves 160, or 53.33 a line.
      expect(box(byId(root, "a"))).toEqual([0, 0, 300, 53.33]);
      expect(box(byId(root, "b"))).toEqual([0, 73.33, 300, 50]);
      expect(box(byId(root, "c"))).toEqual([0, 196.67, 300, 50]);
    });
    test("columns wrap on height and share the width", () => {
      const root = lay(
        <div style={{ width: 500, height: 300, display: "flex", flexDirection: "column", flexWrap: "wrap", columnGap: 40 }}>
          <div id="a" style={{ height: 200 }} /><div id="b" style={{ height: 200 }} />
        </div>,
      );
      expect(box(byId(root, "a"))).toEqual([0, 0, 230, 200]);
      expect(box(byId(root, "b"))).toEqual([270, 0, 230, 200]);
    });
    test("a column with no height has nothing to wrap against", () => {
      const root = lay(<div style={{ width: 500, display: "flex", flexDirection: "column", flexWrap: "wrap" }}><div id="a" style={{ height: 200 }} /><div id="b" style={{ height: 200 }} /></div>);
      expect(box(byId(root, "b"))).toEqual([0, 200, 500, 200]);
    });
    test("a wrapping row can narrow inside its parent, instead of overflowing it", () => {
      const root = lay(
        <div style={{ width: 300, display: "flex" }}>
          <div id="w" style={{ display: "flex", flexWrap: "wrap" }}>{chip("a", 200)}{chip("b", 200)}{chip("c", 200)}</div>
        </div>,
      );
      expect(box(byId(root, "w"))).toEqual([0, 0, 300, 120]);
      expect(box(byId(root, "c"))).toEqual([0, 80, 200, 40]);
    });
    test("text chips wrap by their measured width", () => {
      const label: Style = { fontFamily: inter, fontSize: 40, padding: 10, whiteSpace: "nowrap" };
      const root = lay(
        <div style={{ width: 300, display: "flex", flexWrap: "wrap", gap: 8 }}>
          <div id="a" style={label}>Masks</div><div id="b" style={label}>Blend modes</div><div id="c" style={label}>Strokes</div>
        </div>,
      );
      const [ax, ay, aw] = box(byId(root, "a")) ?? [];
      const [bx, by] = box(byId(root, "b")) ?? [];
      expect([ax, ay]).toEqual([0, 0]);
      expect(aw).toBeGreaterThan(100);
      // "Blend modes" doesn't fit beside "Masks", and "Strokes" doesn't fit beside "Blend modes".
      expect(bx).toBe(0);
      expect(by).toBeGreaterThan(40);
      const [, cy] = box(byId(root, "c")) ?? [];
      expect(cy ?? 0).toBeGreaterThan(by ?? 0);
    });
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
