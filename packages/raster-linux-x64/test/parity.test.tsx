import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { Clip, Film, font, image, Mask, MotionBlur, now, planFilm, scene, Track, Transition, type BlendMode, type Child, type FilmPlan, type Node } from "@tongue-core/film";
import { encodeQoi, FilmRenderer, loadAssets, woff2ToSfnt, type LoadedAssets, type RasterBackend } from "@tongue-core/engine";
import { GpuRaster } from "../../sdk/src/raster/gpu.ts";
import { NativeRaster, type NativeRasterOptions } from "../../sdk/src/raster/native.ts";

// The server rasters against the engine's WebAssembly raster, on whole films built here: the
// native raster must give the same bytes (RGBA, I420, and the fused render-to-I420 path) at every
// band and thread setting; the GPU raster must stay within a few levels.

const fixtures = join(import.meta.dir, "../../engine/test/fixtures");
const inter = font("Inter.woff2", { name: "raster-inter" });
const swatch = image("raster-swatch.jpg", { name: "raster-swatch" });
const ttf = woff2ToSfnt(new Uint8Array(readFileSync(join(fixtures, "fonts/Inter.woff2"))), (b) => new Uint8Array(brotliDecompressSync(b)));
// A small photo-like image: a diagonal ramp with some noise-free texture.
const swatchQoi = encodeQoi({
  width: 64,
  height: 48,
  data: Uint8Array.from({ length: 64 * 48 * 4 }, (_, i) => {
    const p = i >> 2, x = p % 64, y = Math.floor(p / 64), c = i % 4;
    return c === 3 ? 255 : c === 0 ? (x * 4) % 256 : c === 1 ? (y * 5) % 256 : ((x ^ y) * 7) % 256;
  }),
});
const files = new Map<string, Uint8Array>([["fonts/raster-inter.ttf", ttf], ["images/raster-swatch.qoi", swatchQoi]]);
const fetcher = async (path: string): Promise<Uint8Array> => {
  const bytes = files.get(path);
  if (!bytes) throw new Error(`no fixture ${path}`);
  return bytes;
};

const W = 640, H = 360;
const page = (background: string, ...children: ReadonlyArray<Child>): Child => (
  <div style={{ width: "100%", height: "100%", position: "relative", background, fontFamily: inter }}>{children}</div>
);
const card = (
  <div style={{ position: "absolute", left: 40, top: 30, width: 300, height: 160, borderRadius: 22, background: "linear-gradient(135deg, #ffffff 0%, #e8ecf4 100%)", boxShadow: "0 18px 40px rgba(0,0,0,0.45), 0 0 0 1px rgba(255,255,255,0.2)", opacity: 0.9, display: "flex", flexDirection: "column", gap: 8, padding: 20 }}>
    <div style={{ fontSize: 30, fontWeight: 700, color: "#14161a", letterSpacing: -0.5 }}>Rasters agree</div>
    <div style={{ fontSize: 15, color: "#4a5160", lineHeight: 1.4 }}>Every glyph, gradient and shadow, byte for byte.</div>
  </div>
);
const photo = <img src={swatch} style={{ position: "absolute", left: 370, top: 40, width: 230, height: 150, borderRadius: 28, objectFit: "cover", rotate: 4 }} />;
const blurred = <div style={{ position: "absolute", left: 60, top: 230, width: 520, height: 90, borderRadius: 45, background: "radial-gradient(circle at 30% 40%, #f0c060 0%, #c0392b 100%)", blur: 6, opacity: 0.8, turn: 12 }} />;
const mark = (
  <svg viewBox="0 0 24 24" style={{ position: "absolute", left: 580, top: 280, width: 44, height: 44 }}>
    <path d="M12 2 22 20H2z" fill="#7cc48d" />
  </svg>
);

const Left = scene({ name: "left", duration: 30, keys: ["chip", "title"], render: () => page("#101418",
  <div morph="chip" style={{ position: "absolute", left: 30, top: 260, width: 120, height: 60, borderRadius: 14, background: "#d97757" }} />,
  <div morph="title" style={{ position: "absolute", left: 30, top: 40, fontSize: 40, fontWeight: 800, color: "#ffffff" }}>Before</div>) });
const Right = scene({ name: "right", duration: 30, keys: ["chip", "title"], render: () => page("#1c2a22",
  <div morph="chip" style={{ position: "absolute", left: 420, top: 60, width: 190, height: 110, borderRadius: 40, background: "#2f6b4a", boxShadow: "0 10px 30px rgba(0,0,0,0.5)" }} />,
  <div morph="title" style={{ position: "absolute", left: 200, top: 250, fontSize: 56, fontWeight: 600, color: "#f6f2e8" }}>Before</div>) });

const film = (...tracks: ReadonlyArray<Node>) => planFilm(<Film width={W} height={H} fps={30} background="#000000">{tracks}</Film>);

/** Films, and the frames of each worth comparing. */
const films: ReadonlyArray<{ readonly name: string; readonly plan: FilmPlan; readonly frames: ReadonlyArray<number> }> = [
  { name: "a busy page", frames: [0, 12], plan: film(<Track><Clip duration={30}>{page("linear-gradient(120deg, #102030 0%, #283850 60%, #f0c060 100%)", card, photo, blurred, mark)}</Clip></Track>) },
  { name: "a morph", frames: [36, 44, 52], plan: film(<Track><Clip scene={Left} /><Transition.Morph frames={24} /><Clip scene={Right} /></Track>) },
  {
    name: "fade, wipe and push under an overlay",
    frames: [35, 70, 105],
    plan: film(
      <Track>
        <Clip duration={30}>{page("#c0392b", card)}</Clip>
        <Transition.Fade frames={10} />
        <Clip duration={30}>{page("#2f6b4a", photo)}</Clip>
        <Transition.Wipe frames={10} direction="up" />
        <Clip duration={30}>{page("#3d5a80", mark)}</Clip>
        <Transition.Push frames={10} />
        <Clip duration={30}>{page("#8a6d3b", blurred)}</Clip>
      </Track>,
      <Track><Clip duration={120} opacity={0.6}>{page("transparent", <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 8, background: "#fcc00e" }} />)}</Clip></Track>,
    ),
  },
];

// Everything that composites differently from "normal": the blend modes, the color filters and
// masks, alone and on top of each other, over a picture with real detail. Blurs inside make the
// masked layers go through the bands' whole-layer path too.
const wash = page("linear-gradient(120deg, #102030 0%, #a04030 60%, #f0c060 100%)", photo, card);
const blends: ReadonlyArray<BlendMode> = ["multiply", "screen", "overlay", "soft-light", "color-dodge"];
const blendCards = blends.map((blend, i) => (
  <div style={{ position: "absolute", left: 16 + i * 122, top: 40 + i * 30, width: 114, height: 220, borderRadius: 16, background: "linear-gradient(180deg, #808080, #30a0c0)", blend }} />
));
const shape = <div style={{ position: "absolute", left: 60, top: 40, fontFamily: inter, fontSize: 150, fontWeight: 900, color: "#000000", lineHeight: 1 }}>Mask</div>;
const featureFilms: typeof films = [
  { name: "projected borders, content inside a border and blur", frames: [0], plan: film(<Track><Clip duration={30}>{page("#102030",
    <div style={{ position: "absolute", inset: 0, perspective: 820 }}>
      <div style={{ position: "absolute", left: 22, top: 20, width: 510, height: 290, rotate: 17, turn: 29, borderRadius: 90, border: "3px solid #fff080" }} />
      <div style={{ position: "absolute", left: 265, top: 80, width: 320, height: 200, turn: -25, borderRadius: 48, border: "5px solid #60b0f0" }}>
        <div style={{ position: "absolute", left: 130, top: 72, width: 50, height: 50, background: "#ffffff" }} />
      </div>
      <div style={{ position: "absolute", left: 65, top: 80, width: 240, height: 240, turn: 15, borderRadius: 120, blur: 3, border: "7px solid #e05040" }} />
    </div>,
  )}</Clip></Track>) },
  { name: "dissolves, clip blends, shadows and strokes", frames: [10, 16, 40], plan: film(
    <Track>
      <Clip duration={10}>{page("#c0392b", card)}</Clip>
      <Transition.Dissolve frames={14} noise="ridged" edge="#ffb765" size={120} ease="linear" />
      <Clip duration={20}>{page("#2f6b4a", photo)}</Clip>
      <Transition.Dissolve frames={14} noise="cloud" />
      <Clip duration={20}>{page("#3d5a80", <div style={{ position: "absolute", left: 60, top: 60, width: 300, height: 160, borderRadius: 30, background: "#e8e0d0", boxShadow: "inset 8px 10px 22px rgba(0,0,0,0.55), 0 8px 24px rgba(0,0,0,0.4)", fontFamily: inter, fontSize: 60, fontWeight: 800, color: "#ffffff", textShadow: "0 2px 12px rgba(0,0,0,0.6)" }}>Sharp</div>, <svg viewBox="0 0 640 360" style={{ position: "absolute", left: 0, top: 0, width: 640, height: 360 }}><path d="M40 320C160 200 300 340 600 120" stroke="#ffd080" strokeWidth={9} strokeCap="round" trim={0.8} /><path d="M420 60H600V240Z" stroke="#ffffff" strokeWidth={5} strokeJoin="round" fill="#20304080" /></svg>)}</Clip>
    </Track>,
    <Track><Clip duration={60} blend="overlay">{page("linear-gradient(90deg, #303030, #d0d0d0)")}</Clip></Track>,
  ) },
  { name: "motion blur", frames: [6, 12], plan: film(<Track><Clip duration={30}>{page("#1c2a22", photo,
    <MotionBlur samples={6} shutter={270} render={() => <div style={{ position: "absolute", left: now().frame * 24, top: 60 + now().frame * 8, width: 220, height: 120, borderRadius: 30, background: "#d97757", rotate: now().frame * 6, fontFamily: inter, fontSize: 40, color: "#ffffff" }}>Moving</div>} />,
    <MotionBlur samples={4} render={() => <div style={{ position: "absolute", left: 300, top: 220, width: 200, height: 80, background: "#30a0c0", x: now().frame * 9, blur: 3 }} />} />,
  )}</Clip></Track>) },
  { name: "perspective, hinges and corners", frames: [0], plan: film(<Track><Clip duration={30}>{page("#203040",
    <div style={{ position: "absolute", inset: 0, perspective: 900, perspectiveOrigin: [0.4, 0.5] }}>
      <div style={{ position: "absolute", left: 30, top: 30, width: 200, height: 300, turn: -50, transformOrigin: [0, 0.5], background: "#d97757" }}>{card}</div>
      <div style={{ position: "absolute", left: 410, top: 30, width: 200, height: 300, turn: 118, transformOrigin: [1, 0.5], blur: 2 }}>{photo}</div>
    </div>,
    <div style={{ position: "absolute", left: 0, top: 0, width: 320, height: 200 }} corners={[[240, 90], [420, 60], [430, 300], [230, 340]]}>{card}</div>,
    <img src={swatch} style={{ position: "absolute", left: 0, top: 0, width: 200, height: 120 }} corners={[[20, 250], [190, 220], [210, 340], [10, 350]]} />,
  )}</Clip></Track>) },
  { name: "blend modes", frames: [0], plan: film(<Track><Clip duration={30}>{page("#000000", wash, ...blendCards, <div style={{ position: "absolute", left: 40, top: 280, fontFamily: inter, fontSize: 60, fontWeight: 900, color: "#cdb48a", blend: "color-dodge" }}>Oiled</div>)}</Clip></Track>) },
  { name: "color filters", frames: [0], plan: film(<Track><Clip duration={30}>{page("#101418", <div style={{ position: "absolute", inset: 0, contrast: 1.4, hueRotate: 40, saturate: 1.3, brightness: 1.05 }}>{wash}</div>, <img src={swatch} style={{ position: "absolute", left: 20, top: 220, width: 200, height: 120, hueRotate: 200, contrast: 0.5 }} />)}</Clip></Track>) },
  { name: "masks", frames: [0, 15], plan: film(<Track><Clip duration={30}>{page("#203040",
    <Mask invert by={shape}>{wash}</Mask>,
    <Mask by={<div style={{ position: "absolute", left: 340, top: 180, width: 280, height: 160, borderRadius: 40, background: "#000000", blur: 8 }} />}>{page("#d97757", card)}</Mask>,
    <Mask by={<div style={{ position: "absolute", inset: 0, background: "linear-gradient(90deg, #000000 20%, rgba(0,0,0,0) 80%)" }} />} style={{ opacity: 0.7, blend: "screen" }}>{page("#30a060", mark)}</Mask>,
    <Mask by={<svg viewBox="0 0 640 360"><path d="M20 340 L160 200 L300 340Z" fill="#000000" /></svg>}><Mask by={<div style={{ position: "absolute", left: 0, top: 260, width: 640, height: 100, background: "#000000" }} />}>{wash}</Mask></Mask>,
  )}</Clip></Track>) },
];

const loaded = async (): Promise<LoadedAssets> => loadAssets([inter, swatch], fetcher, { audio: false });

/** The wasm raster's RGBA and I420 for a frame. */
async function reference(plan: FilmPlan, frame: number, scale: number) {
  const r = await FilmRenderer.create(plan, await loaded());
  r.render(frame, { scale });
  return { rgba: r.rgba8(), yuv: r.yuv420() };
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.from(a).equals(Buffer.from(b));
const maxDiff = (a: Uint8Array, b: Uint8Array) => {
  let m = a.length === b.length ? 0 : 255;
  for (let i = 0; i < Math.min(a.length, b.length); i++) m = Math.max(m, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
  return m;
};

describe("native raster", () => {
  const settings: ReadonlyArray<readonly [string, NativeRasterOptions]> = [["auto bands", {}], ["whole frames", { bands: "off" }], ["16-row bands", { bands: 16 }], ["4 threads", { threads: 4 }]];
  for (const { name, plan, frames } of [...films, ...featureFilms]) {
    test(`${name}: byte-identical to wasm at 1× and 2×, every band setting, fused or not`, async () => {
      for (const scale of [1, 2]) {
        for (const frame of frames) {
          const want = await reference(plan, frame, scale);
          for (const [setting, options] of settings) {
            const native = await NativeRaster.create(options);
            const r = await FilmRenderer.create(plan, await loaded(), native);
            r.render(frame, { scale });
            expect({ setting, scale, frame, rgba: same(r.rgba8(), want.rgba), yuv: same(r.yuv420(), want.yuv) }).toEqual({ setting, scale, frame, rgba: true, yuv: true });
            // The fused path the video pipeline uses: draw and convert into a caller's buffer.
            const list = r.prepare(frame, { scale });
            const yuv = new Uint8Array(want.yuv.length);
            native.renderInto(list, "yuv420p", yuv);
            const rgba = new Uint8Array(want.rgba.length);
            native.renderInto(list, "rgba", rgba);
            expect({ setting, scale, frame, fusedYuv: same(yuv, want.yuv), fusedRgba: same(rgba, want.rgba) }).toEqual({ setting, scale, frame, fusedYuv: true, fusedRgba: true });
            native.dispose();
          }
        }
      }
      // verify also runs these with the wasm raster in JSC's interpreter alone, many times slower
      // than its JITs: the largest film takes over half a minute there.
    }, 120_000);
  }

  test("errors come back as RasterErrors with the library's message", async () => {
    const native: RasterBackend = await NativeRaster.create();
    native.init(64, 64);
    expect(() => native.render(new Uint8Array([1, 2, 3, 4]))).toThrow("render failed");
    native.dispose();
    expect(() => native.init(64, 64)).toThrow("used after dispose");
  });
});

/** The GPU raster. This package's tests run on a Linux machine with a render node, so a missing
 *  one fails the test instead of skipping it. */
const gpu = (): Promise<GpuRaster> => GpuRaster.create();

describe("GPU raster", () => {
  test("within a few levels of the wasm raster", async () => {
    const probe = await gpu();
    probe.dispose();
    for (const { name, plan, frames } of [...films, ...featureFilms]) {
      for (const frame of frames) {
        const want = await reference(plan, frame, 1);
        const raster = await gpu();
        if (!raster) return;
        const r = await FilmRenderer.create(plan, await loaded(), raster);
        r.render(frame, { scale: 1 });
        expect({ name, frame, rgbaWithin12: maxDiff(r.rgba8(), want.rgba) <= 12, yuvWithin12: maxDiff(r.yuv420(), want.yuv) <= 12 }).toEqual({ name, frame, rgbaWithin12: true, yuvWithin12: true });
        const fused = new Uint8Array(want.yuv.length);
        raster.renderInto(r.prepare(frame, { scale: 1 }), "yuv420p", fused);
        expect(maxDiff(fused, want.yuv)).toBeLessThanOrEqual(12);
        raster.dispose();
      }
    }
  }, 120_000); // The whole matrix shares a test, including hosts with software EGL.
});
