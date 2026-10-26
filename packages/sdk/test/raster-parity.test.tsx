import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { Clip, Film, font, image, planFilm, scene, Track, Transition, type Child, type FilmPlan, type Node } from "@tongue-core/film";
import { encodeQoi, FilmRenderer, loadAssets, woff2ToSfnt, type LoadedAssets, type RasterBackend } from "@tongue-core/engine";
import { GpuRaster, gpuRasterAvailable } from "../src/raster/gpu.ts";
import { NativeRaster, nativeRasterAvailable, type NativeRasterOptions } from "../src/raster/native.ts";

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
  for (const { name, plan, frames } of films) {
    test.skipIf(!nativeRasterAvailable())(`${name}: byte-identical to wasm at 1× and 2×, every band setting, fused or not`, async () => {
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
    });
  }

  test.skipIf(!nativeRasterAvailable())("errors come back as RasterErrors with the library's message", async () => {
    const native: RasterBackend = await NativeRaster.create();
    native.init(64, 64);
    expect(() => native.render(new Uint8Array([1, 2, 3, 4]))).toThrow("render failed");
    native.dispose();
    expect(() => native.init(64, 64)).toThrow("used after dispose");
  });
});

/** The GPU raster, when this machine has one (and a driver that answers). */
async function gpu(): Promise<GpuRaster | null> {
  if (!gpuRasterAvailable()) return null;
  return GpuRaster.create().catch(() => null);
}

describe("GPU raster", () => {
  test.skipIf(!gpuRasterAvailable())("within a few levels of the wasm raster", async () => {
    const probe = await gpu();
    if (!probe) return; // a render node, but no driver that answers: nothing to compare
    probe.dispose();
    for (const { name, plan, frames } of films) {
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
  });
});
