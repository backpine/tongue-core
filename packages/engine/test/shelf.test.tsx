import { describe, expect, test } from "bun:test";
import { Clip, Film, image, planFilm, Track, video } from "@tongue-core/film";
import { encodeQoi } from "../src/assets/codecs/qoi.ts";
import { importedFiles, importedPath } from "../src/assets/paths.ts";
import { AssetShelf, ImageNotLoaded } from "../src/assets/store.ts";
import { Raster } from "../src/raster/raster.ts";
import { FilmRenderer } from "../src/render/renderer.ts";

// A shelf of assets filled a file at a time: frames draw once their files are there, never before.

const green = encodeQoi({ width: 2, height: 2, data: Uint8Array.from({ length: 16 }, (_, i) => [0, 200, 0, 255][i % 4] ?? 255) });
const yellow = encodeQoi({ width: 2, height: 2, data: Uint8Array.from({ length: 16 }, (_, i) => [250, 250, 0, 255][i % 4] ?? 255) });

describe("drawing with few images held", () => {
  const solid = (size: number, r: number) => encodeQoi({ width: size, height: size, data: Uint8Array.from({ length: size * size * 4 }, (_, i) => [r, 90, 40, 255][i % 4] ?? 255) });

  test("a frame says which image it is missing, and draws the same once it has it", async () => {
    const pic = image("held-a.png");
    const plan = planFilm(<Film width={64} height={36} fps={30} background="#000000"><Track><Clip image={pic} duration={30} /></Track></Film>, { assets: [pic] });
    const shelf = new AssetShelf();
    const renderer = await FilmRenderer.create(plan, shelf);
    let missing: unknown = null;
    try {
      renderer.displayList(5);
    } catch (e) {
      missing = e;
    }
    if (!(missing instanceof ImageNotLoaded)) throw new Error("the frame should have asked for its image");
    expect(missing.asset.name).toBe("held-a");
    expect(missing.message).toContain("not loaded");
  });

  test("keepOnly frees what a frame doesn't draw, and frames stay byte-identical", async () => {
    const pics = [image("held-1.png"), image("held-2.png"), image("held-3.png"), image("held-4.png"), image("held-5.png"), image("held-6.png")];
    const clips = pics.map((src) => <Clip image={src} duration={10} />);
    const plan = planFilm(<Film width={64} height={36} fps={30} background="#000000"><Track>{clips}</Track></Film>, { assets: pics });
    const files = pics.map((_, i) => solid(1024, 40 * i));
    const add = (shelf: AssetShelf, i: number) => {
      const asset = pics[i], bytes = files[i];
      if (!asset || !bytes) throw new Error("no such picture");
      shelf.add(asset, importedPath(asset), bytes);
    };

    // The reference: everything loaded, nothing let go.
    const everything = new AssetShelf();
    pics.forEach((_, i) => add(everything, i));
    const reference = await Raster.create();
    const full = await FilmRenderer.create(plan, everything, reference);
    const expected = pics.map((_, i) => {
      full.render(i * 10 + 5);
      return [...full.rgba8()];
    });
    const heldAll = reference.memoryBytes;

    const shelf = new AssetShelf();
    const raster = await Raster.create();
    const renderer = await FilmRenderer.create(plan, shelf, raster);
    // Twice through, so each image is let go and loaded again.
    for (const i of [0, 1, 2, 3, 4, 5, 0, 3]) {
      add(shelf, i);
      const out = renderer.displayList(i * 10 + 5);
      expect(renderer.keepOnly(out)).toEqual([`held-${i + 1}`]);
      renderer.draw(out);
      expect([...renderer.rgba8()]).toEqual(expected[i] ?? []);
    }
    const image1024 = 1024 * 1024 * 4 * (4 / 3);
    expect(raster.memoryBytes).toBeLessThan(heldAll - 3 * image1024);
  });
});

describe("AssetShelf", () => {
  test("a frame draws once its files are on the shelf, and refuses before", async () => {
    const pic = image("shelf-pic.png"), clip = video("shelf-clip.mp4");
    const plan = planFilm(<Film width={64} height={36} fps={30} background="#000000"><Track><Clip image={pic} duration={30} /><Clip video={clip} in={0} out={1} /></Track></Film>);
    const shelf = new AssetShelf();
    const renderer = await FilmRenderer.create(plan, shelf);
    const px = (x: number, y: number) => [...renderer.rgba8().subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 3)];
    expect(() => renderer.render(5)).toThrow(/not loaded/);

    const picAsset = plan.assets.find((a) => a.name === "shelf-pic");
    const clipAsset = plan.assets.find((a) => a.name === "shelf-clip");
    if (!picAsset || !clipAsset) throw new Error("the film should declare both assets");
    const [picPath] = importedFiles(picAsset);
    if (!picPath) throw new Error("an image is one file");
    shelf.add(picAsset, picPath, green);
    expect(shelf.has(picPath)).toBe(true);
    // Into the raster ahead of the first frame that shows it; drawing then finds it there.
    renderer.preloadImage("shelf-pic");
    renderer.preloadImage("not-on-the-shelf");
    renderer.render(5);
    expect(px(10, 10)).toEqual([0, 200, 0]);

    // A video is its info and then its poster.
    const [info, poster] = importedFiles(clipAsset);
    if (!info || !poster) throw new Error("a video is two files");
    expect(() => shelf.add(clipAsset, poster, yellow)).toThrow(/before its info/);
    shelf.add(clipAsset, info, new TextEncoder().encode(JSON.stringify({ width: 64, height: 36, fps: 30, frames: 30, duration: 1 })));
    shelf.add(clipAsset, poster, yellow);
    renderer.render(40);
    expect(px(10, 10)).toEqual([250, 250, 0]);
  });
});
