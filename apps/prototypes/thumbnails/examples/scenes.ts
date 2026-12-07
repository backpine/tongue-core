import type { ImageLayer, Layer, Paint, Scene, TextLayer } from "../src/scene.ts";

const fonts = {
  Anton: "fonts/Anton-Regular.ttf",
  "DM Serif Display": "fonts/DMSerifDisplay-Regular.ttf",
  "Archivo Black": "fonts/ArchivoBlack-Regular.ttf",
  "Space Mono": "fonts/SpaceMono-Regular.ttf",
  "Barlow Condensed": "fonts/BarlowCondensed-ExtraBold.ttf",
};
const white = "#f9f5e8";
const ink = "#17141c";
const mono = "Space Mono";
const serif = "DM Serif Display";
const condensed = "Barlow Condensed";
const black = "Archivo Black";

function rect(id: string, x: number, y: number, width: number, height: number, fill: Paint,
  props: Partial<Extract<Layer, { type: "rect" }>> = {}): Layer {
  return { type: "rect", id, x, y, width, height, fill, ...props };
}

function image(name: string, props: Partial<ImageLayer> = {}): ImageLayer {
  return { type: "image", id: name, src: `assets/${name}.webp`, x: 0, y: 0, width: 1280, height: 720, ...props };
}

function type(id: string, text: string, x: number, y: number, size: number, fill: string, props: Partial<TextLayer> = {}): TextLayer {
  return { type: "text", id, x, y, text, size, fill, family: "Anton", ...props };
}

function label(text: string, x: number, y: number, fill: string, props: Partial<TextLayer> = {}): TextLayer {
  return type("label", text, x, y, 24, fill, { family: mono, tracking: 2.25, ...props });
}

function shade(id: string, color: string, end: number, width = 1280, height = 720): Layer {
  return rect(id, 0, 0, width, height, { from: [0, 0], to: [end, 0], stops: [[0, color], [1, "#00000000"]] });
}

function scene(background: string, layers: Layer[], width = 1280, height = 720): Scene {
  const entries = Object.entries(fonts).filter(([family]) => layers.some((layer) => layer.type === "text" && layer.family === family));
  return { version: 1, width, height, background, fonts: Object.fromEntries(entries), layers };
}

export type Sample = {
  id: string;
  title: string;
  purpose: string;
  category: "Photography" | "Type & graphics" | "Cutout & collage";
  strategy: string;
  scene: Scene;
};

export const samples: readonly Sample[] = [
  {
    id: "above-the-treeline", title: "Above the treeline", purpose: "Outdoor documentary", category: "Photography",
    strategy: "A cold full-bleed photograph, a restrained directional scrim and a two-line serif headline.",
    scene: scene("#223944", [
      image("alpine"), shade("scrim", "#091924e6", 0.72), rect("rule", 78, 110, 90, 6, "#ff9b65"),
      label("THE ALPINE JOURNAL", 78, 137, "#ffb88f"),
      type("headline", "Above the\ntreeline.", 70, 191, 137, white, { family: serif, leading: 115, tracking: -3 }),
      type("caption", "WINTER IN THE DOLOMITES", 80, 565, 22, white, { family: mono, tracking: 2 }),
    ]),
  },
  {
    id: "hear-the-difference", title: "Hear the difference", purpose: "Headphone review", category: "Photography",
    strategy: "Hard product lighting, condensed display type, and an orange accent sampled from the headphones.",
    scene: scene("#1a111b", [
      image("audio"), shade("scrim", "#150e1bf5", 0.69),
      label("HEADPHONE TEST", 72, 95, "#ffac7d"),
      type("headline-first", "HEAR THE", 68, 184, 151, white, { tracking: -1 }),
      type("headline-last", "DIFFERENCE", 68, 343, 133, "#ff895b", { tracking: -2 }),
      rect("rule", 75, 565, 470, 3, "#ff895b75"),
    ]),
  },
  {
    id: "stop-buying-gear", title: "Stop buying gear", purpose: "Creator commentary", category: "Cutout & collage",
    strategy: "The alpha cutout crosses a type block, with a cast shadow and an angled highlight.",
    scene: scene("#eee6d7", [
      rect("sun", 721, 64, 526, 526, "#edb332", { radius: 263 }),
      rect("panel", 0, 565, 1280, 155, "#db503f"),
      label("CREATOR NOTES", 70, 77, "#752b27"),
      type("headline", "STOP BUYING\nGEAR.", 60, 151, 131, ink, { leading: 141, tracking: -1.6, family: condensed }),
      rect("underline", 63, 455, 269, 15, "#e95746", { rotate: -5 }),
      image("portrait", { x: 674, y: 12, width: 606, height: 708, fit: "contain", focal: [1, 1],
        shadow: { x: -15, y: 12, blur: 30, color: "#23111662" } }),
      type("footer", "WHAT ACTUALLY MATTERS", 70, 619, 29, ink, { family: black }),
    ]),
  },
  {
    id: "better-coffee", title: "Better coffee", purpose: "Kitchen tutorial", category: "Photography",
    strategy: "A high-key still life, warm tonal overlay, and a short high-contrast headline.",
    scene: scene("#f2ce69", [
      image("coffee"), shade("amber-light", "#f5d378", 0.49),
      rect("tag", 70, 79, 250, 46, "#282025", { radius: 23 }),
      label("POUR-OVER 101", 195, 89, white, { size: 20, align: "center", tracking: 1 }),
      type("headline", "Better\ncoffee.", 62, 175, 149, "#392021", { family: serif, leading: 122, tracking: -4 }),
      type("caption", "A five-minute ritual", 74, 508, 36, "#392021", { family: serif }),
    ]),
  },
  {
    id: "the-last-lap", title: "The last lap", purpose: "Motorsport story", category: "Photography",
    strategy: "A desaturated motion plate with an angled red stripe and stacked, staggered type.",
    scene: scene("#141a22", [
      image("track", { saturate: 0.6 }), shade("scrim", "#141a25f4", 0.62),
      rect("stripe", -31, 447, 660, 45, "#f14f45", { rotate: -6 }),
      label("TRACK STORIES", 78, 96, "#cce0ef"),
      type("headline", "THE LAST\nLAP", 71, 173, 165, white, { family: condensed, leading: 140, tracking: 1, rotate: -6 }),
    ]),
  },
  {
    id: "borrowed-time", title: "Borrowed time", purpose: "Ocean documentary", category: "Photography",
    strategy: "Photo texture, a deep green graded shadow and oversized title lettering.",
    scene: scene("#123d3a", [
      image("ocean"), shade("water", "#062d2ee5", 0.8),
      type("headline", "Borrowed\ntime", 75, 160, 135, "#f2f2d8", { family: serif, leading: 112, tracking: -3 }),
      rect("rule", 82, 485, 61, 3, "#a8e1be"),
      label("LIFE AT THE WATERLINE", 82, 515, "#d5f2dd", { size: 22 }),
    ]),
  },
  {
    id: "better-after-dark", title: "Better after dark", purpose: "Studio tour", category: "Photography",
    strategy: "Warm practical light, a lightly blurred falloff and type set into the darkest portion of the room.",
    scene: scene("#2d190e", [
      image("desk", { blur: 1.2, saturate: 0.84 }),
      shade("scrim", "#1e110df2", 0.66),
      label("THE NIGHT SHIFT", 83, 116, "#fbc68f"),
      type("headline", "Better\nafter dark.", 76, 187, 116, "#fff0d4", { family: serif, leading: 104, tracking: -1 }),
      rect("rule", 83, 508, 115, 4, "#e1a36d"),
    ]),
  },
  {
    id: "dinner-in-twenty", title: "Dinner in 20", purpose: "Weeknight recipe", category: "Photography",
    strategy: "A bright color field, a cropped dish and an oversized number that holds up at feed size.",
    scene: scene("#f7b3c5", [
      image("meal"), shade("pink", "#f3b1c2", 0.54),
      label("THE WEEKNIGHT TABLE", 78, 108, "#461c57"),
      type("headline", "DINNER IN", 71, 194, 111, "#34215f", { family: condensed, tracking: -1 }),
      type("number", "20", 62, 293, 254, "#34215f", { tracking: -9, family: black }),
      type("minutes", "MIN", 368, 448, 55, "#34215f", { family: condensed }),
    ]),
  },
  {
    id: "concrete-quiet", title: "Concrete quiet", purpose: "Architecture essay", category: "Photography",
    strategy: "Quiet cool color grading, asymmetrical placement and a thin frame to set an editorial tone.",
    scene: scene("#3c465d", [
      image("architecture"), shade("scrim", "#24263de0", 0.65),
      rect("left-rule", 78, 113, 2, 474, "#e2e6ff9c"),
      label("BUILT ENVIRONMENTS", 104, 128, "#e2e6ff", { size: 20 }),
      type("headline", "Concrete\nquiet.", 99, 213, 118, white, { family: serif, leading: 102, tracking: -2 }),
    ]),
  },
  {
    id: "the-handheld-era", title: "The handheld era", purpose: "Retro gaming retrospective", category: "Cutout & collage",
    strategy: "A floating transparent product, two geometric backplates, a rotated object and a long shadow.",
    scene: scene("#caec76", [
      rect("disk", 745, 70, 470, 470, "#8d6be9", { radius: 235 }),
      rect("floor", 0, 544, 1280, 176, "#b7da5a"),
      label("POCKET HISTORY", 76, 95, "#2b1b37"),
      type("headline", "THE\nHANDHELD\nERA", 72, 156, 107, "#241932", { family: black, leading: 113, tracking: -3.5 }),
      image("console", { x: 673, y: 46, width: 570, height: 640, fit: "contain", rotate: 10,
        shadow: { x: 22, y: 34, blur: 62, color: "#291a4980" } }),
    ]),
  },
  {
    id: "after-mile-zero", title: "After mile zero", purpose: "Thriller / narrative trailer", category: "Photography",
    strategy: "A low-key road scene, red accent and sparse typography modeled on a film title card.",
    scene: scene("#10231d", [
      image("nightroad"), shade("scrim", "#081413f2", 0.63),
      label("A SHORT FILM", 75, 105, "#ff7774"),
      type("headline", "AFTER\nMILE ZERO", 75, 198, 113, "#eeeddf", { leading: 130, tracking: 5, family: condensed }),
      rect("rule", 79, 537, 83, 4, "#fa5655"),
    ]),
  },
  {
    id: "anatomy-of-a-bloom", title: "Anatomy of a bloom", purpose: "Botanical essay", category: "Photography",
    strategy: "Soft photo field, a limited lavender palette, and a tall magazine-style text stack.",
    scene: scene("#c5a7c2", [
      image("orchid"), shade("tint", "#d3b4d1", 0.58),
      label("THE BOTANICAL SERIES", 77, 100, "#462037"),
      type("headline", "Anatomy\nof a bloom", 70, 190, 113, "#35192b", { family: serif, leading: 103, tracking: -3.5 }),
      rect("rule", 80, 507, 302, 2, "#35192b80"),
    ]),
  },
  {
    id: "ship-smaller", title: "Ship smaller", purpose: "Engineering talk", category: "Type & graphics",
    strategy: "Two ink colors, a strict left edge, and shrinking bars that give the headline a visual counterpart.",
    scene: scene("#181a25", [
      rect("bar-wide", 755, 138, 453, 99, "#a49afb", { radius: 9 }),
      rect("bar-mid", 882, 288, 326, 99, "#7c6de5", { radius: 9 }),
      rect("bar-short", 992, 438, 216, 99, "#5346b8", { radius: 9 }),
      label("SOFTWARE DESIGN", 75, 91, "#b8aefc"),
      type("headline", "Ship\nsmaller.", 70, 156, 145, "#f8f4fc", { family: black, leading: 136, tracking: -7 }),
      type("caption", "LESS SURFACE AREA", 80, 534, 25, "#b8aefc", { family: mono, tracking: 1.5 }),
    ]),
  },
  {
    id: "scale-up", title: "Scale up", purpose: "Business explainer", category: "Type & graphics",
    strategy: "A simple rising chart replaces a photograph. Each plotted bar is an editable rectangle.",
    scene: scene("#ffce54", [
      rect("bar-1", 728, 440, 104, 165, "#c35b2b", { radius: 10 }),
      rect("bar-2", 858, 355, 104, 250, "#a64734", { radius: 10 }),
      rect("bar-3", 988, 252, 104, 353, "#733440", { radius: 10 }),
      rect("bar-4", 1118, 115, 104, 490, "#43243e", { radius: 10 }),
      label("BUSINESS FUNDAMENTALS", 72, 105, "#562b3c"),
      type("headline", "SCALE\nUP", 67, 180, 181, "#321f35", { family: condensed, leading: 151, tracking: 2 }),
    ]),
  },
  {
    id: "render-faster", title: "Render faster", purpose: "Editing workflow tutorial", category: "Type & graphics",
    strategy: "Geometric motion cues, an angled panel and outlined letterforms create separation on a dark ground.",
    scene: scene("#14254f", [
      rect("panel", 728, -75, 560, 900, "#2345ab", { rotate: -20 }),
      rect("dash-1", 802, 188, 382, 43, "#70e4ee", { rotate: -19 }),
      rect("dash-2", 853, 308, 375, 43, "#70e4ee", { rotate: -19, opacity: 0.72 }),
      rect("dash-3", 902, 429, 357, 43, "#70e4ee", { rotate: -19, opacity: 0.46 }),
      label("EDITING WORKFLOW", 74, 113, "#a9f0f2"),
      type("line-one", "RENDER", 67, 189, 152, white, { family: condensed, tracking: 1 }),
      type("line-two", "FASTER", 67, 322, 175, "#82eef2", { family: condensed,
        stroke: { color: "#12214d", width: 9 }, shadow: { color: "#0a102dba", x: 8, y: 12, blur: 12 } }),
    ]),
  },
  {
    id: "same-shot-new-mood", title: "Same shot, new mood", purpose: "Color grading tutorial", category: "Cutout & collage",
    strategy: "Two cropped copies of one source compare grayscale against saturation, with a title across the seam.",
    scene: scene("#092922", [
      image("ocean", { id: "before", width: 640, focal: [0.72, 0.5], grayscale: 1 }),
      image("ocean", { id: "after", x: 640, width: 640, focal: [0.72, 0.5], saturate: 1.5 }),
      rect("divider", 637, 0, 6, 720, "#f8f1d5"),
      rect("gradient", 0, 0, 1280, 720, { from: [0, 0], to: [0, 1], stops: [[0, "#08131168"], [0.38, "#00000000"], [1, "#051411e8"]] }),
      label("COLOR GRADING", 640, 69, white, { align: "center" }),
      type("headline", "SAME SHOT, NEW MOOD", 640, 537, 96, white, { align: "center", family: condensed, tracking: 1,
        shadow: { color: "#09100cd0", blur: 12, x: 0, y: 5 } }),
    ]),
  },
  {
    id: "a-room-of-your-own", title: "A room of your own", purpose: "Design interview cover", category: "Cutout & collage",
    strategy: "A centered editorial layout with a rounded cropped portrait and a blush paper field.",
    scene: scene("#ead0cf", [
      rect("frame", 231, 82, 618, 568, "#bb7f88", { radius: 295 }),
      image("portrait", { x: 246, y: 94, width: 588, height: 553, radius: 268, fit: "cover", focal: [0.5, 0.14] }),
      label("THE DESIGN INTERVIEW", 540, 691, "#652e46", { align: "center" }),
      type("headline", "A room of\nyour own.", 540, 760, 115, "#3d2130", { align: "center", family: serif, leading: 103, tracking: -1.5 }),
    ], 1080, 1080),
  },
  {
    id: "before-sunrise", title: "Before sunrise", purpose: "Vertical documentary cover", category: "Photography",
    strategy: "A purpose-built vertical crop with lower-third text and a vertically graded contrast strip.",
    scene: scene("#192c3a", [
      image("alpine", { width: 720, height: 1280, focal: [0.73, 0.5] }),
      rect("scrim", 0, 360, 720, 920, { from: [0, 0], to: [0, 1], stops: [[0, "#00000000"], [0.5, "#14202f70"], [1, "#111d2afa"]] }),
      label("THE ALPINE JOURNAL", 66, 725, "#ffb88f"),
      type("headline", "Before\nsunrise.", 61, 787, 121, white, { family: serif, leading: 112, tracking: -3 }),
      rect("rule", 67, 1087, 122, 5, "#fe9b68"),
    ], 720, 1280),
  },
  {
    id: "coffee-field-notes", title: "Coffee field notes", purpose: "Square recipe-series cover", category: "Cutout & collage",
    strategy: "A rounded image inset and large centered caption turn a widescreen photograph into a square poster.",
    scene: scene("#b23d32", [
      rect("mat", 41, 41, 998, 998, "#f5cf80", { radius: 28 }),
      image("coffee", { x: 83, y: 82, width: 914, height: 582, focal: [0.86, 0.5], radius: 11 }),
      label("BREW GUIDE", 540, 710, "#8a322a", { align: "center" }),
      type("headline", "Coffee field notes", 540, 780, 94, "#5e2928", { align: "center", family: serif, tracking: -2 }),
    ], 1080, 1080),
  },
  {
    id: "three-better-cuts", title: "Three better cuts", purpose: "Vertical editing lesson", category: "Type & graphics",
    strategy: "Large outlined type over staggered transparent panels, with a separate safe zone for the title.",
    scene: scene("#24182d", [
      rect("tile-1", 420, 200, 360, 310, "#db5782", { radius: 23, rotate: 32, blend: "screen" }),
      rect("tile-2", 308, 325, 360, 310, "#a663dd", { radius: 23, rotate: 32, blend: "screen" }),
      rect("tile-3", 196, 450, 360, 310, "#5e7dd5", { radius: 23, rotate: 32, blend: "screen" }),
      label("EDITING LESSON", 58, 115, "#fcbfdb"),
      type("number", "3", 52, 243, 395, "#f5b9dd", { family: black, stroke: { color: "#22162d", width: 13 } }),
      type("headline", "BETTER\nCUTS", 52, 784, 154, "#fff1f9", { family: condensed, leading: 137, tracking: 1 }),
    ], 720, 1280),
  },
];

export const comparisonIds = ["above-the-treeline", "stop-buying-gear", "render-faster", "same-shot-new-mood", "three-better-cuts"];
export const engines = ["native-canvas", "browser-canvas", "html"] satisfies readonly import("../src/render.ts").Engine[];
