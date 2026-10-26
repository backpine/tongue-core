import { describe, expect, test } from "bun:test";
import { Clip, Film, planFilm, Track, video } from "@tongue-core/film";
import { AssetShelf } from "../src/assets/store.ts";
import { importedFiles } from "../src/assets/paths.ts";
import { encodeYuvImage, packedPlanes, yuvSize, yuvToRgba, type YuvFormat } from "../src/media/yuv.ts";
import { FilmRenderer } from "../src/render/renderer.ts";

// Video frames as YUV: the raster converts them itself, with the same integer arithmetic as
// yuvToRgba, so a decoded frame gives the same pixels wherever it is drawn.

const W = 64, H = 36;

/** A frame with every kind of value in it: a luma ramp, chroma ramps the other way. */
function frame(format: YuvFormat): Uint8Array {
  const data = new Uint8Array(yuvSize(W, H));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data[y * W + x] = 16 + ((x * 7 + y * 3) % 220);
  const cw = W / 2, ch = H / 2;
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const u = 16 + ((x * 11) % 225), v = 16 + ((y * 13 + x) % 225);
    if (format === "I420") { data[W * H + y * cw + x] = u; data[W * H + cw * ch + y * cw + x] = v; }
    else { data[W * H + (y * cw + x) * 2] = u; data[W * H + (y * cw + x) * 2 + 1] = v; }
  }
  return data;
}

describe("YUV video frames", () => {
  test("the raster draws a YUV frame exactly as yuvToRgba converts it, in both layouts", async () => {
    const clip = video("yuv-clip.mp4");
    const plan = planFilm(<Film width={W} height={H} fps={30} background="#000000"><Track><Clip video={clip} in={0} out={1} /></Track></Film>);
    const asset = plan.assets.find((a) => a.name === "yuv-clip");
    const [info] = asset ? importedFiles(asset) : [];
    if (!asset || !info) throw new Error("the film declares its video");
    const shelf = new AssetShelf();
    shelf.add(asset, info, new TextEncoder().encode(JSON.stringify({ width: W, height: H, fps: 30, frames: 30, duration: 1 })));
    const renderer = await FilmRenderer.create(plan, shelf);
    for (const format of ["I420", "NV12"] satisfies ReadonlyArray<YuvFormat>) {
      const data = frame(format);
      const planes = packedPlanes(format, W, H);
      const image = encodeYuvImage({ format, width: W, height: H, data, planes });
      renderer.render(5, { video: { frame: () => image } });
      const expected = yuvToRgba({ format, width: W, height: H, data, planes });
      expect(Buffer.from(renderer.rgba8()).equals(Buffer.from(expected))).toBe(true);
    }
  });

  test("planes with padded rows pack to the same image", () => {
    const data = frame("I420");
    const cw = W / 2, ch = H / 2;
    const padded = new Uint8Array((W + 8) * H + 2 * (cw + 4) * ch);
    // Y rows 8 bytes longer, chroma rows 4 bytes longer.
    for (let y = 0; y < H; y++) padded.set(data.subarray(y * W, y * W + W), y * (W + 8));
    const uAt = (W + 8) * H, vAt = uAt + (cw + 4) * ch;
    for (let y = 0; y < ch; y++) {
      padded.set(data.subarray(W * H + y * cw, W * H + y * cw + cw), uAt + y * (cw + 4));
      padded.set(data.subarray(W * H + cw * ch + y * cw, W * H + cw * ch + y * cw + cw), vAt + y * (cw + 4));
    }
    const a = encodeYuvImage({ format: "I420", width: W, height: H, data, planes: packedPlanes("I420", W, H) });
    const b = encodeYuvImage({ format: "I420", width: W, height: H, data: padded, planes: [{ offset: 0, stride: W + 8 }, { offset: uAt, stride: cw + 4 }, { offset: vAt, stride: cw + 4 }] });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});
