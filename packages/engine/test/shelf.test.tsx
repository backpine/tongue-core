import { describe, expect, test } from "bun:test";
import { Clip, Film, image, planFilm, Track, video } from "@tongue-core/film";
import { encodeQoi } from "../src/assets/codecs/qoi.ts";
import { importedFiles } from "../src/assets/paths.ts";
import { AssetShelf } from "../src/assets/store.ts";
import { FilmRenderer } from "../src/render/renderer.ts";

// A shelf of assets filled a file at a time: frames draw once their files are there, never before.

const green = encodeQoi({ width: 2, height: 2, data: Uint8Array.from({ length: 16 }, (_, i) => [0, 200, 0, 255][i % 4] ?? 255) });
const yellow = encodeQoi({ width: 2, height: 2, data: Uint8Array.from({ length: 16 }, (_, i) => [250, 250, 0, 255][i % 4] ?? 255) });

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
