import { chromePath } from "../../scripts/chrome.ts";
// Tongue's flex layout against Chrome's, box for box: the same elements laid out by both, wrapping
// in every combination that matters. CSS is what agents write from, so it's what wrapping must match.
// Usage: bun tools/ui-bench/flex-check.ts            (exit code 0 when everything holds)
import { jsx } from "@tongue-core/film/jsx-runtime";
import { chromium } from "playwright-core";
import { box, byId, lay } from "../../packages/engine/test/helpers.ts";

type Css = Readonly<Record<string, string | number>>;
/** Chrome lays out in 64ths of a pixel, and rounding adds up across a line; Tongue doesn't round. */
const CHROME_ROUNDS = 1 / 32;
interface Case {
  readonly name: string;
  readonly parent: Css;
  readonly kids: ReadonlyArray<Css>;
  /** Children of the first kid, for a wrapping box inside another. */
  readonly nested?: ReadonlyArray<Css>;
}

const row = (extra: Css = {}): Css => ({ display: "flex", flexWrap: "wrap", width: 500, ...extra });
const col = (extra: Css = {}): Css => ({ display: "flex", flexDirection: "column", flexWrap: "wrap", height: 300, width: 500, ...extra });
const chip = (width: number, height = 40, extra: Css = {}): Css => ({ width, height, flexShrink: 0, ...extra });
const chips = (...widths: ReadonlyArray<number>) => widths.map((w) => chip(w));

const CASES: ReadonlyArray<Case> = [
  { name: "breaks when the next item won't fit", parent: row(), kids: chips(200, 200, 200, 200, 200) },
  { name: "an exact fit stays on the line", parent: row(), kids: chips(250, 250, 250) },
  { name: "gaps count toward fitting", parent: row({ gap: 20 }), kids: chips(240, 240, 240) },
  { name: "rowGap and columnGap apart", parent: row({ rowGap: 7, columnGap: 31 }), kids: chips(150, 150, 150, 150) },
  { name: "margins count toward fitting", parent: row(), kids: [chip(200, 40, { marginLeft: 30, marginRight: 30 }), chip(200, 40, { marginTop: 10 }), chip(100)] },
  { name: "an item wider than the line sits alone", parent: row(), kids: chips(100, 700, 100) },
  { name: "lines take their tallest item", parent: row({ alignItems: "flex-start" }), kids: [chip(300, 30), chip(300, 90), chip(100, 60)] },
  { name: "stretch fills each line, not the box", parent: row(), kids: [{ width: 300 }, chip(300, 90), { width: 100 }, chip(100, 25)] },
  { name: "alignItems center within each line", parent: row({ alignItems: "center" }), kids: [chip(200, 20), chip(200, 80), chip(300, 50), chip(300, 10)] },
  { name: "alignItems end within each line", parent: row({ alignItems: "flex-end" }), kids: [chip(200, 20), chip(200, 80), chip(300, 50), chip(300, 10)] },
  { name: "alignSelf overrides per item", parent: row({ alignItems: "flex-start" }), kids: [chip(200, 80), chip(200, 20, { alignSelf: "flex-end" }), chip(100, 20, { alignSelf: "center" })] },
  { name: "justifyContent center per line", parent: row({ justifyContent: "center" }), kids: chips(200, 200, 300) },
  { name: "justifyContent end per line", parent: row({ justifyContent: "flex-end" }), kids: chips(200, 200, 300) },
  { name: "space-between per line", parent: row({ justifyContent: "space-between" }), kids: chips(100, 100, 100, 300, 300) },
  { name: "space-around per line", parent: row({ justifyContent: "space-around" }), kids: chips(100, 100, 300, 300) },
  { name: "space-evenly per line", parent: row({ justifyContent: "space-evenly" }), kids: chips(100, 100, 300, 300) },
  { name: "grow shares each line's own space", parent: row(), kids: [{ flexGrow: 1, width: 200, height: 40 }, { flexGrow: 3, width: 200, height: 40 }, { flexGrow: 1, width: 300, height: 40 }] },
  { name: "flex basis decides the line, grow fills it", parent: row({ gap: 10 }), kids: [{ flexGrow: 1, flexBasis: 200, height: 40 }, { flexGrow: 1, flexBasis: 200, height: 40 }, { flexGrow: 1, flexBasis: 200, height: 40 }] },
  { name: "auto margins per line", parent: row(), kids: [chip(100, 40, { marginLeft: "auto" }), chip(100), chip(400, 40, { marginRight: "auto" })] },
  { name: "percent widths", parent: row(), kids: [{ width: "50%", height: 40 }, { width: "50%", height: 40 }, { width: "25%", height: 40 }] },
  { name: "padding and borders shrink the line", parent: row({ padding: 20, border: "5px solid #000" }), kids: chips(220, 220, 220) },
  { name: "max-width caps the hypothetical size", parent: row(), kids: [{ width: 400, maxWidth: 200, height: 40 }, { width: 400, maxWidth: 250, height: 40 }, { width: 200, height: 40 }] },
  { name: "lines share a definite height", parent: row({ height: 300 }), kids: [{ width: 300 }, chip(300, 50), { width: 300 }] },
  { name: "shared height, with a row gap", parent: row({ height: 300, rowGap: 20 }), kids: [chip(300, 50), chip(300, 50), chip(300, 50)] },
  { name: "shared height, centered in each line", parent: row({ height: 300, alignItems: "center" }), kids: [chip(300, 50), chip(300, 50)] },
  { name: "one line in a definite height", parent: row({ height: 300 }), kids: [{ width: 100 }, chip(100, 50)] },
  { name: "lines taller than a definite height overflow", parent: row({ height: 60 }), kids: [chip(300, 50), chip(300, 50), chip(300, 50)] },
  { name: "column: breaks on height", parent: col({ alignItems: "flex-start" }), kids: [chip(100, 120), chip(100, 120), chip(100, 120)] },
  { name: "column: columns share the width", parent: col(), kids: [{ height: 200 }, { height: 200 }, { height: 200 }] },
  { name: "column: gaps both ways", parent: col({ rowGap: 10, columnGap: 40, alignItems: "flex-start" }), kids: [chip(90, 140), chip(90, 140), chip(90, 140)] },
  { name: "column: justify per column", parent: col({ justifyContent: "center", alignItems: "flex-start" }), kids: [chip(90, 200), chip(90, 200)] },
  { name: "wrap with nothing to wrap", parent: row(), kids: chips(100, 100) },
  { name: "nowrap still shrinks instead", parent: { display: "flex", width: 500 }, kids: [{ flexBasis: 300, height: 40 }, { flexBasis: 300, height: 40 }] },
  { name: "the box grows to hold its lines", parent: row({ padding: 10, rowGap: 6 }), kids: chips(300, 300, 300) },
  { name: "wrapping inside a narrower flex row", parent: { display: "flex", width: 300 }, kids: [{ display: "flex", flexWrap: "wrap" }], nested: chips(200, 200, 200) },
  { name: "wrapping inside a shrink-to-fit column", parent: { display: "flex", flexDirection: "column", alignItems: "flex-start", width: 450 }, kids: [{ display: "flex", flexWrap: "wrap", gap: 10 }], nested: chips(200, 200, 200) },
  { name: "wrapping beside a fixed sibling", parent: { display: "flex", width: 600, gap: 20 }, kids: [{ display: "flex", flexWrap: "wrap", flexGrow: 1 }, chip(200)], nested: chips(150, 150, 150) },
  { name: "wrapping inside a block", parent: { width: 410 }, kids: [{ display: "flex", flexWrap: "wrap", columnGap: 10 }], nested: chips(200, 200, 200) },
  { name: "wrapping inside an absolute box", parent: { position: "relative", width: 500, height: 400 }, kids: [{ position: "absolute", left: 10, top: 10, right: 90, display: "flex", flexWrap: "wrap" }], nested: chips(200, 200, 200) },
];

const cssName = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const NO_UNIT: ReadonlySet<string> = new Set(["flexGrow", "flexShrink"]);
const cssOf = (style: Css) => Object.entries(style).map(([k, v]) => `${cssName(k)}:${typeof v === "number" && !NO_UNIT.has(k) ? `${v}px` : v}`).join(";");
// Tongue spells the two ends "start" and "end".
const tongueValue = (v: string | number) => (v === "flex-start" ? "start" : v === "flex-end" ? "end" : v);
const tongueStyle = (style: Css): Css => Object.fromEntries(Object.entries(style).map(([k, v]) => [k, tongueValue(v)]));

const tongueBoxes = (c: Case) => {
  const inner = (c.nested ?? []).map((kid, i) => jsx("div", { id: `n${i}`, style: tongueStyle(kid) }));
  const tree = jsx("div", { id: "p", style: tongueStyle(c.parent), children: c.kids.map((kid, i) => jsx("div", { id: `k${i}`, style: tongueStyle(kid), children: i === 0 ? inner : [] })) });
  const root = lay(tree);
  return [box(byId(root, "p")), ...c.kids.map((_, i) => box(byId(root, `k${i}`))), ...inner.map((_, i) => box(byId(root, `n${i}`)))];
};

const browser = await chromium.launch({ executablePath: chromePath });
const page = await browser.newPage();
let failures = 0;
for (const c of CASES) {
  const inner = (c.nested ?? []).map((kid) => `<div style="${cssOf(kid)}"></div>`).join("");
  const kids = c.kids.map((kid, i) => `<div style="${cssOf(kid)}">${i === 0 ? inner : ""}</div>`).join("");
  await page.setContent(`<!doctype html><style>*{box-sizing:border-box;margin:0}</style><div id="p" style="${cssOf(c.parent)}">${kids}</div>`);
  const chrome = await page.evaluate(() => {
    const p = document.getElementById("p");
    if (!p) return [];
    const at = p.getBoundingClientRect();
    // Every box from the same origin, as Tongue's layout reports them.
    const within = (k: Element): [number, number, number, number] => {
      const r = k.getBoundingClientRect();
      return [r.left - at.left, r.top - at.top, r.width, r.height];
    };
    return [within(p), ...[...p.children].map(within), ...[...(p.children[0]?.children ?? [])].map(within)];
  });
  const ours = tongueBoxes(c);
  const same = ours.length === chrome.length && ours.every((b, i) => b !== null && b.every((v, n) => Math.abs(v - (chrome[i]?.[n] ?? NaN)) < CHROME_ROUNDS));
  if (!same) failures++;
  console.log(`  ${same ? "ok  " : "FAIL"}  ${c.name}${same ? "" : `\n          tongue ${JSON.stringify(ours)}\n          chrome ${JSON.stringify(chrome)}`}`);
}
await browser.close();
console.log(failures === 0 ? `flex check passed: ${CASES.length} layouts match Chrome` : `${failures} of ${CASES.length} layouts differ from Chrome`);
process.exit(failures === 0 ? 0 : 1);
