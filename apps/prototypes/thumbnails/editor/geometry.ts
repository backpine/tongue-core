import { imageFrame, layerPivot, setTextStyle } from "../src/canvas.ts";
import type { Layer } from "../src/scene.ts";
import { browserLayer } from "./media.ts";
import type { Media } from "./media.ts";

export type Point = { x: number; y: number };
type Bounds = { x: number; y: number; width: number; height: number };

function box(layer: Layer, ctx: CanvasRenderingContext2D, media: Media): Bounds {
  const rendered = browserLayer(layer, media);
  if (rendered.type === "text") {
    ctx.save();
    setTextStyle(ctx, rendered);
    const lines = rendered.text.split("\n");
    const width = Math.max(rendered.size / 3, ...lines.map((line) => ctx.measureText(line).width));
    ctx.restore();
    const x = rendered.align === "right" ? -width : rendered.align === "center" ? -width / 2 : 0;
    return { x, y: 0, width, height: (rendered.leading ?? rendered.size) * lines.length };
  }
  if (rendered.type === "image" && rendered.fit === "contain") {
    const image = media.images.get(rendered.src);
    if (image) {
      const [x, y, width, height] = imageFrame(rendered, image.width, image.height);
      return { x, y, width, height };
    }
  }
  return { x: 0, y: 0, width: rendered.width, height: rendered.height };
}

function rotate({ x, y }: Point, angle: number): Point {
  const radians = angle * Math.PI / 180;
  return { x: x * Math.cos(radians) - y * Math.sin(radians), y: x * Math.sin(radians) + y * Math.cos(radians) };
}

function toScene(layer: Layer, p: Point): Point {
  const [px, py] = layerPivot(layer);
  const point = rotate({ x: p.x - px, y: p.y - py }, layer.rotate ?? 0);
  return { x: point.x + layer.x + px, y: point.y + layer.y + py };
}

export function corners(layer: Layer, ctx: CanvasRenderingContext2D, media: Media): readonly Point[] {
  const { x, y, width, height } = box(layer, ctx, media);
  return [
    { x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height },
  ].map((point) => toScene(layer, point));
}

const masks = new WeakMap<HTMLImageElement, ImageData>();

function imageHit(layer: Extract<Layer, { type: "image" }>, point: Point, media: Media) {
  const image = media.images.get(layer.src);
  if (!image) return true;
  const [x, y, width, height] = imageFrame(layer, image.width, image.height);
  let mask = masks.get(image);
  if (!mask) {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 320 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return true;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    mask = context.getImageData(0, 0, canvas.width, canvas.height);
    masks.set(image, mask);
  }
  const px = Math.min(mask.width - 1, Math.max(0, Math.floor((point.x - x) / width * mask.width)));
  const py = Math.min(mask.height - 1, Math.max(0, Math.floor((point.y - y) / height * mask.height)));
  return (mask.data[(py * mask.width + px) * 4 + 3] ?? 0) > 32;
}

export function hitTest(layers: readonly Layer[], point: Point, ctx: CanvasRenderingContext2D, media: Media) {
  for (const layer of [...layers].reverse()) {
    if (layer.opacity === 0) continue;
    const [px, py] = layerPivot(layer);
    const local = rotate({ x: point.x - layer.x - px, y: point.y - layer.y - py }, -(layer.rotate ?? 0));
    const position = { x: local.x + px, y: local.y + py };
    const b = box(layer, ctx, media);
    if (position.x < b.x || position.y < b.y || position.x > b.x + b.width || position.y > b.y + b.height) continue;
    if (layer.type === "image" && !imageHit(layer, position, media)) continue;
    return layer;
  }
  return undefined;
}
