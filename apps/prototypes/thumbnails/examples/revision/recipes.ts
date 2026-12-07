import type { Edit } from "../../src/edits.ts";
import type { Layer, Paint, TextLayer } from "../../src/scene.ts";

const serif = "DM Serif Display";
const bold = "Archivo Black";
const tall = "Barlow Condensed";
const mono = "Space Mono";
const paper = "#f7eedc";
const fonts = {
  [serif]: "DMSerifDisplay-Regular.ttf",
  [bold]: "ArchivoBlack-Regular.ttf",
  [tall]: "BarlowCondensed-ExtraBold.ttf",
  [mono]: "SpaceMono-Regular.ttf",
};
type ImageLayer = Extract<Layer, { type: "image" }>;
type RectLayer = Extract<Layer, { type: "rect" }>;
const type = (id: string, text: string, x: number, y: number, size: number, fill: string, style: Partial<TextLayer> = {}): Layer =>
  ({ type: "text", id, x, y, text, size, fill, family: tall, ...style });
const rect = (id: string, x: number, y: number, width: number, height: number, fill: Paint, style: Partial<RectLayer> = {}): Layer =>
  ({ type: "rect", id, x, y, width, height, fill, ...style });
const art = (name: string, style: Partial<ImageLayer> = {}): Layer =>
  ({ type: "image", id: "art", src: `../../../examples/assets/${name}.webp`, x: 0, y: 0, width: 1280, height: 720, ...style });
const caption = (text: string, x: number, y: number, color: string): Layer => type("caption", text, x, y, 23, color, { family: mono, tracking: 2 });
const fade = (color: string, end: number, width = 1280, height = 720): Layer =>
  rect("scrim", 0, 0, width, height, { from: [0, 0], to: [end, 0], stops: [[0, color], [1, "#00000000"]] });
const setText = (changes: typeof import("../../src/scene.ts").TextChanges.Type): Edit => ({ op: "setText", id: "title", changes });
const move = (id: string, x: number, y: number): Edit => ({ op: "move", id, to: { x, y } });
const imageEdit = (changes: typeof import("../../src/scene.ts").ImageChanges.Type): Edit => ({ op: "setImage", id: "art", changes });

export type Recipe = {
  id: string; title: string; category: "Editorial" | "Cutout" | "Graphic";
  width: number; height: number; background: string;
  draft: readonly Edit[]; refine: readonly Edit[]; critique: string; subject: string;
};

function recipe(
  id: string, title: string, category: Recipe["category"], background: string, layers: Layer[],
  refine: Edit[], critique: string, width = 1280, height = 720, subject = "art",
): Recipe {
  const usedFonts = new Set(layers.flatMap((layer) => layer.type === "text" ? [layer.family] : []));
  const draft: Edit[] = Object.entries(fonts).filter(([family]) => usedFonts.has(family)).map(([family, file]) => ({
    op: "font", family, src: `../../../examples/fonts/${file}`,
  }));
  draft.push(...layers.map((layer): Edit => ({ op: "add", layer })));
  return { id, title, category, width, height, background, draft, refine, critique, subject };
}

export const recipes = [
  recipe("the-long-way", "The long way", "Editorial", "#965f3b", [
    art("desert"), fade("#392014f0", .64), caption("OVERLAND FILM", 75, 106, "#ffd19c"),
    type("title", "The long\nway.", 69, 184, 133, paper, { family: serif, leading: 115, tracking: -2 }),
    rect("rule", 76, 486, 90, 5, "#ff9d65"),
  ], [setText({ size: 150, leading: 124 }), move("rule", 76, 502)], "Raised the headline scale and moved the rule clear of the enlarged second line."),
  recipe("gravity-well", "Gravity well", "Editorial", "#191423", [
    art("space"), fade("#140f22d9", .62), caption("ASTRONOMY ESSAY", 73, 104, "#ff9a71"),
    type("title", "GRAVITY\nWELL", 68, 178, 139, "#e8e3fa", { family: bold, leading: 130, tracking: -5 }),
  ], [setText({ size: 125, leading: 113 }), move("title", 68, 207)], "Tightened the stack and dropped it closer to the horizon while clearing the planet."),
  recipe("the-record-room", "The record room", "Editorial", "#191513", [
    art("vinyl"), fade("#171210ed", .69), caption("VINYL LISTENING GUIDE", 73, 109, "#faa478"),
    type("title", "The record\nroom.", 67, 197, 125, paper, { family: serif, leading: 111, tracking: -2 }),
  ], [setText({ size: 141, leading: 116 }), move("title", 65, 183)], "Balanced the large vinyl disc with heavier whitespace around a larger headline."),
  recipe("make-room", "Make room", "Editorial", "#6a5442", [
    art("house"), fade("#312216d9", .62), rect("line", 76, 113, 3, 475, "#f5c68a"),
    caption("A SMALL-SPACE STUDIO", 99, 124, "#f0c68e"),
    type("title", "Make\nroom.", 97, 196, 142, "#fff0d8", { family: serif, leading: 119, tracking: -3 }),
  ], [setText({ size: 156, leading: 129 }), move("caption", 105, 142)], "Increased the serif title and let the vertical rule align the separate text blocks."),
  recipe("waterline", "Waterline", "Editorial", "#062e2b", [
    art("ocean"), fade("#042526d9", .62), caption("OCEAN FIELDWORK", 73, 99, "#b2e1d2"),
    type("title", "Waterline", 66, 222, 125, "#f1f1cf", { family: serif, tracking: -5 }),
    rect("rule", 74, 399, 62, 3, "#b2e1d2"),
  ], [setText({ size: 148 }), move("rule", 76, 425), imageEdit({ saturate: .88 })], "Expanded the single word and softened the teal so the shape of the wave reads cleanly."),
  recipe("cold-start", "Cold start", "Editorial", "#253845", [
    art("alpine", { grayscale: .32 }), fade("#121f31ee", .65), caption("COLD WEATHER SYSTEMS", 77, 112, "#9bd4ef"),
    type("title", "COLD\nSTART", 71, 187, 167, "#effaff", { leading: 146, tracking: 3 }),
  ], [setText({ leading: 136, tracking: 0 }), move("title", 72, 205)], "Closed the line gap and tightened the lettering for a more compact silhouette."),
  recipe("corner-speed", "Corner speed", "Editorial", "#202b49", [
    art("track"), fade("#101d3ae8", .66), rect("stripe", 64, 470, 455, 13, "#fb5f68", { rotate: -6 }),
    caption("TRACK TECHNIQUE", 74, 110, "#cddcf9"),
    type("title", "CORNER\nSPEED", 76, 184, 144, "#f5f4ef", { leading: 130, rotate: -6 }),
  ], [setText({ size: 153, leading: 132 }), move("stripe", 72, 480)], "Raised the angled headline while moving the red stripe clear of the type and car."),
  recipe("night-shift", "Night shift", "Editorial", "#201513", [
    art("desk"), fade("#20110ae6", .69), caption("STUDIO SESSION", 72, 126, "#efaa69"),
    type("title", "NIGHT\nSHIFT", 74, 208, 149, "#ffddb1", { family: bold, tracking: -9, leading: 133 }),
  ], [setText({ size: 156, leading: 126, fill: "#fff0ce" }), move("title", 65, 198)], "Brought the title closer to lamp warmth without losing letter separation in the dark."),
  recipe("the-first-boil", "The first boil", "Cutout", "#f3be73", [
    rect("disk", 726, 92, 490, 490, "#f3d994", { radius: 245 }),
    rect("foot", 0, 579, 1280, 141, "#e8a556"),
    art("teapot", { x: 667, y: 89, width: 610, height: 568, fit: "contain", rotate: -5, shadow: { x: 14, y: 25, blur: 46, color: "#542c2360" } }),
    caption("CERAMIC DESIGN", 72, 122, "#774023"),
    type("title", "The first\nboil.", 66, 190, 134, "#332445", { family: serif, leading: 115 }),
  ], [imageEdit({ rotate: -10, width: 542, height: 497 }), move("art", 684, 134), setText({ size: 148, leading: 121 })], "Stepped back the kettle, then increased the headline so the two forms share the composition."),
  recipe("find-your-pace", "Find your pace", "Cutout", "#131e1d", [
    rect("beam", 821, -200, 278, 1110, "#b8ea68", { rotate: 25 }),
    rect("beam-two", 1020, -200, 94, 1110, "#4d795b", { rotate: 25 }),
    art("runner", { x: 664, y: 28, width: 560, height: 672, fit: "contain", shadow: { x: -14, y: 14, blur: 26, color: "#101c18d0" } }),
    caption("RUNNING FORM", 73, 120, "#bce98c"),
    type("title", "FIND YOUR\nPACE", 72, 205, 145, "#f4f5db", { leading: 125 }),
  ], [imageEdit({ width: 590, height: 658 }), move("art", 650, 46), setText({ size: 155, leading: 134 })], "Adjusted the runner’s framing and boosted the title to hold its own against the bright track stripes."),
  recipe("still-useful", "Still useful?", "Cutout", "#ddd3f1", [
    rect("disk", 783, 107, 440, 440, "#a296e2", { radius: 220 }),
    art("console", { x: 714, y: 76, width: 504, height: 583, fit: "contain", rotate: -9,
      shadow: { x: 19, y: 27, blur: 42, color: "#29194870" } }),
    caption("HARDWARE REVISITED", 73, 102, "#4f3f71"),
    type("title", "STILL\nUSEFUL?", 71, 175, 135, "#2e2345", { family: bold, leading: 125, tracking: -5 }),
  ], [setText({ size: 138, leading: 128 }), imageEdit({ rotate: -16, width: 482, height: 555 }), move("art", 765, 82)], "Added angle to the device silhouette and opened a gap around the question mark."),
  recipe("work-smarter", "Work smarter", "Cutout", "#d8e3f3", [
    rect("disk", 738, 87, 515, 515, "#e2bd60", { radius: 258 }),
    rect("foot", 0, 571, 1280, 149, "#657ccc"),
    caption("CREATOR WORKFLOW", 76, 94, "#3a508a"),
    type("title", "WORK\nSMARTER", 71, 162, 143, "#182446", { leading: 144, tracking: -1 }),
    art("portrait", { x: 650, y: 24, width: 630, height: 696, fit: "contain", focal: [1, 1] }),
  ], [setText({ size: 153, leading: 130 }), move("title", 70, 191), imageEdit({ width: 578 }), move("art", 701, 24)], "Pulled the portrait right to keep the headline clear, then closed the title spacing."),
  recipe("the-cut-list", "The cut list", "Graphic", "#2d1f38", [
    rect("art", 739, 111, 442, 490, "#5f3c84", { radius: 25, rotate: -12 }),
    rect("slot-1", 821, 198, 246, 54, "#dda9f2", { radius: 8, rotate: -12 }),
    rect("slot-2", 832, 292, 262, 54, "#c38be8", { radius: 8, rotate: -12 }),
    rect("slot-3", 848, 391, 211, 54, "#f3c16e", { radius: 8, rotate: -12 }),
    caption("VIDEO EDITING", 75, 109, "#eccbff"),
    type("title", "THE CUT\nLIST", 72, 197, 155, "#fbecfc", { leading: 139 }),
  ], [setText({ size: 164, leading: 136 }), move("slot-3", 844, 401)], "Made the title one strong silhouette and aligned the third bar with the angle of the list."),
  recipe("small-input-big-output", "Small input, big output", "Graphic", "#f2e597", [
    rect("art", 885, 135, 265, 467, "#5033a1", { radius: 23 }),
    rect("b2", 742, 316, 113, 286, "#8862d9", { radius: 17 }),
    rect("b1", 619, 442, 95, 160, "#b08fed", { radius: 14 }),
    caption("SYSTEMS THINKING", 69, 111, "#554183"),
    type("title", "SMALL INPUT.\nBIG OUTPUT.", 66, 205, 110, "#251748", { leading: 105 }),
  ], [setText({ size: 114, leading: 118 }), move("b1", 644, 442)], "Gave the title two equally legible lines and cleared room for the smallest bar."),
  recipe("color-outside", "Color outside", "Graphic", "#202b5a", [
    rect("art", 827, 144, 286, 336, "#f191b2", { rotate: 17, radius: 10 }),
    rect("panel-2", 891, 212, 263, 323, "#79bdde", { rotate: 17, radius: 10, blend: "screen" }),
    rect("panel-3", 951, 279, 246, 293, "#ffd76d", { rotate: 17, radius: 10, blend: "screen" }),
    caption("COLOR THEORY", 73, 119, "#b4c9fe"),
    type("title", "COLOR\nOUTSIDE", 70, 206, 150, "#fff4ce", { leading: 132 }),
  ], [setText({ size: 157, leading: 135 }), { op: "setRect", id: "panel-3", changes: { opacity: .88 } }], "Calmed the brightest panel and enlarged the title until the diagrams and type carried equal weight."),
  recipe("cut-faster", "Cut faster", "Graphic", "#f75e4f", [
    rect("art", 762, 61, 505, 586, "#30244d", { radius: 250, rotate: -12 }),
    rect("dash1", 805, 252, 300, 32, "#fdd593", { rotate: -12 }),
    rect("dash2", 841, 349, 300, 32, "#fdd593", { rotate: -12 }),
    rect("dash3", 870, 446, 300, 32, "#fdd593", { rotate: -12 }),
    caption("EDITING SHORTCUTS", 76, 117, "#401f3e"),
    type("title", "CUT\nFASTER", 70, 206, 159, "#2b1f3c", { family: bold, leading: 132, tracking: -8 }),
  ], [setText({ size: 148, leading: 122 }), move("title", 69, 213), move("dash1", 821, 246)], "Pulled in the wide word and moved the leading dash to make the speed motif easier to scan."),
  recipe("pour-slow", "Pour slow", "Cutout", "#aad6f5", [
    rect("disk", 209, 109, 662, 662, "#d0e7f5", { radius: 331 }),
    art("teapot", { x: 179, y: 130, width: 722, height: 637, fit: "contain",
      shadow: { x: 16, y: 25, blur: 40, color: "#2b507e60" } }),
    type("title", "Pour slow.", 540, 786, 146, "#172d63", { family: serif, align: "center", tracking: -2 }),
    caption("KITCHEN OBJECT STUDY", 71, 70, "#234674"),
  ], [imageEdit({ width: 657, height: 580, rotate: -8 }), move("art", 209, 152), setText({ size: 160 })], "Shrank and angled the kettle to fit the circular mat, then made the caption line bolder at square feed size.", 1080, 1080),
  recipe("the-good-plate", "The good plate", "Editorial", "#dd8eae", [
    rect("mat", 42, 42, 996, 996, "#f8c5d5", { radius: 28 }),
    art("meal", { x: 83, y: 82, width: 914, height: 602, radius: 15, focal: [.9, .5] }),
    type("title", "The good plate", 540, 787, 104, "#4c2463", { family: serif, align: "center", tracking: -3 }),
    caption("THE WEEKNIGHT SERIES", 88, 721, "#6d375d"),
  ], [imageEdit({ focal: [1, .5], height: 609 }), setText({ size: 114 }), move("title", 540, 796)], "Shifted the crop toward the plate and made the square headline fill more of the mat.", 1080, 1080),
  recipe("blue-hour", "Blue hour", "Editorial", "#282944", [
    art("architecture", { width: 1080, height: 730, focal: [.86, .5] }),
    rect("panel", 0, 715, 1080, 365, "#252541"),
    caption("ARCHITECTURE AT DUSK", 69, 791, "#bebaf5"),
    type("title", "Blue hour.", 64, 844, 132, "#ece6fa", { family: serif, tracking: -3 }),
  ], [setText({ size: 148 }), move("title", 63, 833), imageEdit({ focal: [.98, .5] })], "Recentered the chapel in the crop and squeezed more scale out of the short title.", 1080, 1080),
  recipe("petal-study", "Petal study", "Editorial", "#e2c8e1", [
    art("orchid", { x: 81, y: 83, width: 918, height: 665, radius: 17, focal: [.87, .5] }),
    caption("BOTANICAL NOTES", 87, 787, "#743559"),
    type("title", "Petal study.", 81, 838, 131, "#4c2345", { family: serif }),
  ], [imageEdit({ focal: [1, .45], height: 652 }), setText({ size: 146, tracking: -4 }), move("title", 80, 819)], "Brought the bloom closer to the crop edge and tied the text to the inset’s left edge.", 1080, 1080),
  recipe("one-more-mile", "One more mile", "Editorial", "#3a1f1a", [
    art("desert", { width: 720, height: 1280, focal: [.74, .5] }),
    rect("scrim", 0, 464, 720, 816, { from: [0, 0], to: [0, 1], stops: [[0, "#00000000"], [1, "#312019fa"]] }),
    caption("OVERLAND NOTES", 58, 833, "#ffca95"),
    type("title", "ONE MORE\nMILE", 53, 886, 112, "#fff0d7", { leading: 102 }),
  ], [imageEdit({ focal: [.93, .5] }), setText({ size: 127, leading: 116 }), move("title", 54, 881)], "Reframed for the trail and enlarged the title in the lower contrast zone.", 720, 1280),
  recipe("after-the-signal", "After the signal", "Editorial", "#171e2c", [
    art("nightroad", { width: 720, height: 1280, focal: [.74, .5] }),
    rect("scrim", 0, 704, 720, 576, { from: [0, 0], to: [0, 1], stops: [[0, "#00000000"], [1, "#131a24fa"]] }),
    caption("A SHORT FILM", 59, 892, "#ff978f"),
    type("title", "AFTER THE\nSIGNAL", 55, 945, 101, "#f3e5e0", { leading: 93, tracking: 5 }),
  ], [imageEdit({ focal: [.91, .5] }), setText({ size: 108, leading: 103, tracking: 2 }), move("title", 54, 925)], "Moved the red light toward the vertical center and left a clearer margin under the title.", 720, 1280),
  recipe("run-the-rep", "Run the rep", "Cutout", "#d6eca1", [
    rect("disk", 100, 110, 550, 550, "#abc975", { radius: 275 }),
    art("runner", { x: 46, y: 113, width: 640, height: 742, fit: "contain", rotate: -2 }),
    caption("FORM DRILL", 55, 838, "#3e6035"),
    type("title", "RUN THE\nREP", 51, 899, 130, "#233d38", { family: bold, leading: 119, tracking: -8 }),
  ], [imageEdit({ width: 624, height: 696, rotate: -7 }), move("art", 48, 124), setText({ size: 125, leading: 116 })], "Lifted the runner out of the text area and checked both ends of the stride at vertical feed size.", 720, 1280),
  recipe("reset-the-timeline", "Reset the timeline", "Graphic", "#21203c", [
    rect("art", 79, 228, 572, 99, "#cd98e4", { radius: 11, rotate: -11 }),
    rect("bar2", 135, 413, 504, 99, "#a295ed", { radius: 11, rotate: -11 }),
    rect("bar3", 60, 599, 422, 99, "#f6a285", { radius: 11, rotate: -11 }),
    caption("EDITING LAB", 54, 106, "#ded1f7"),
    type("title", "RESET THE\nTIMELINE", 51, 837, 119, "#f8eefb", { leading: 111, tracking: 1 }),
  ], [setText({ size: 128, leading: 119 }), move("bar3", 78, 591), move("title", 53, 802)], "Closed the gap under the graphic and kept the headline safely inside the vertical edges.", 720, 1280),
] satisfies readonly Recipe[];
