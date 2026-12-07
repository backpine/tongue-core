import { PNG } from "pngjs";
import { references, source } from "./reference.ts";

type Rect = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
const root = new URL("../out/bottle-review/", import.meta.url);
const column = 320;
const row = 416;
const border = 9;
const sheet = new PNG({ width: column * 4 + border * 5, height: row * 2 + border * 3 });

function draw(image: PNG, src: Rect, dst: Rect, background: readonly [number, number, number]) {
  for (let y = 0; y < dst.height; y++) {
    const sy = src.y + (y + 0.5) * src.height / dst.height - 0.5;
    const y0 = Math.max(src.y, Math.floor(sy));
    const y1 = Math.min(src.y + src.height - 1, y0 + 1);
    const ty = Math.max(0, sy - y0);
    for (let x = 0; x < dst.width; x++) {
      const sx = src.x + (x + 0.5) * src.width / dst.width - 0.5;
      const x0 = Math.max(src.x, Math.floor(sx));
      const x1 = Math.min(src.x + src.width - 1, x0 + 1);
      const tx = Math.max(0, sx - x0);
      const target = 4 * ((dst.y + y) * sheet.width + dst.x + x);
      for (const [channel, back] of background.entries()) {
        const pixel = (x1: number, y1: number) => {
          const index = 4 * (image.width * y1 + x1);
          const opacity = (image.data[index + 3] ?? 0) / 255;
          return (image.data[index + channel] ?? 0) * opacity + back * (1 - opacity);
        };
        sheet.data[target + channel] = Math.round(
          (pixel(x0, y0) * (1 - tx) + pixel(x1, y0) * tx) * (1 - ty) +
          (pixel(x0, y1) * (1 - tx) + pixel(x1, y1) * tx) * ty,
        );
      }
      sheet.data[target + 3] = 255;
    }
  }
}

function bounds(image: PNG): Rect {
  let x0 = image.width;
  let y0 = image.height;
  let x1 = 0;
  let y1 = 0;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if ((image.data[4 * (image.width * y + x) + 3] ?? 0) <= 171) continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

function fill(rect: Rect, color: readonly [number, number, number]) {
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const offset = 4 * (y * sheet.width + x);
      sheet.data[offset] = color[0];
      sheet.data[offset + 1] = color[1];
      sheet.data[offset + 2] = color[2];
      sheet.data[offset + 3] = 255;
    }
  }
}

fill({ x: 0, y: 0, width: sheet.width, height: sheet.height }, [239, 235, 230]);
for (const [index, ref] of references.entries()) {
  const photo = PNG.sync.read(await source("matrix-support-" + ref.view + "-cutout.png", ref.cutout));
  const bytes = await Bun.file(new URL("angle-" + (index + 1) + ".png", root)).arrayBuffer();
  const render = PNG.sync.read(Buffer.from(bytes));
  const x = border + index * (column + border);
  const top = border;
  const originals = bounds(photo);
  if (originals.width < 1 || originals.height < 1) throw new Error(ref.view + " is empty");
  const photoHeight = 342;
  const photoWidth = Math.round(originals.width * (photoHeight / originals.height));
  const neutral: readonly [number, number, number] = [193, 185, 174];
  fill({ x, y: top, width: column, height: row }, neutral);
  draw(photo, originals, {
    x: x + Math.round((column - photoWidth) / 2), y: top + Math.round((row - photoHeight) / 2),
    width: photoWidth, height: photoHeight,
  }, neutral);
  const cropWidth = Math.round(render.height * column / row);
  draw(render, {
    x: Math.round((render.width - cropWidth) / 2), y: 0, width: cropWidth, height: render.height,
  }, { x, y: top + row + border, width: column, height: row }, neutral);
}

const path = new URL("matrix-support-four-view-proof.png", root);
await Bun.write(path, PNG.sync.write(sheet));
console.log(path.pathname);
