import type { ImageLayer, Layer, Paint, Scene, TextLayer } from "./scene.ts";

type Context<Image> = Pick<CanvasRenderingContext2D,
  "save" | "restore" | "translate" | "rotate" | "beginPath" | "roundRect" | "clip"
  | "fill" | "fillRect" | "createLinearGradient" | "measureText" | "fillText" | "strokeText"
  | "fillStyle" | "strokeStyle" | "lineWidth" | "lineJoin" | "textAlign" | "textBaseline"
  | "font" | "letterSpacing" | "globalAlpha" | "globalCompositeOperation" | "filter"
  | "shadowColor" | "shadowBlur" | "shadowOffsetX" | "shadowOffsetY"> & {
  drawImage(image: Image, x: number, y: number, width: number, height: number): void;
};

export function imageFilter(layer: ImageLayer): string {
  if (!layer.blur && !layer.grayscale && (layer.saturate ?? 1) === 1) return "none";
  return `blur(${layer.blur ?? 0}px) grayscale(${layer.grayscale ?? 0}) saturate(${layer.saturate ?? 1})`;
}

export function fontFamily(name: string): string {
  return ["sans-serif", "serif", "monospace", "system-ui"].includes(name) ? name : JSON.stringify(name);
}

export function imageFrame(layer: ImageLayer, sw: number, sh: number): [number, number, number, number] {
  const { width, height, fit = "cover", focal = [0.5, 0.5] } = layer;
  if (fit === "stretch") return [0, 0, width, height];
  const ratio = fit === "cover" ? Math.max(width / sw, height / sh) : Math.min(width / sw, height / sh);
  const w = sw * ratio, h = sh * ratio;
  return [(width - w) * focal[0], (height - h) * focal[1], w, h];
}

export function layerPivot(layer: Layer): [number, number] {
  return layer.type === "text" ? [0, 0] : [layer.width / 2, layer.height / 2];
}

function fill<Image>(ctx: Context<Image>, paint: Paint, w: number, h: number) {
  if (typeof paint === "string") return paint;
  const gradient = ctx.createLinearGradient(paint.from[0] * w, paint.from[1] * h, paint.to[0] * w, paint.to[1] * h);
  for (const [offset, color] of paint.stops) gradient.addColorStop(offset, color);
  return gradient;
}

export function drawCanvas<Image extends { width: number; height: number }>(
  ctx: Context<Image>, scene: Scene, images: ReadonlyMap<string, Image>,
  surface: (width: number, height: number) => { context: Context<Image>; image: Image },
  opaque = false,
): void {
  if (scene.background) {
    ctx.fillStyle = scene.background;
    ctx.fillRect(0, 0, scene.width, scene.height);
  }

  for (const layer of scene.layers) {
    ctx.save();
    ctx.globalAlpha = layer.opacity ?? 1;
    ctx.globalCompositeOperation = layer.blend ?? "source-over";
    ctx.translate(layer.x, layer.y);
    const [pivotX, pivotY] = layerPivot(layer);
    if (layer.rotate) {
      ctx.translate(pivotX, pivotY);
      ctx.rotate(layer.rotate * Math.PI / 180);
      ctx.translate(-pivotX, -pivotY);
    }
    if (layer.shadow) {
      ctx.shadowColor = layer.shadow.color;
      ctx.shadowBlur = layer.shadow.blur;
      ctx.shadowOffsetX = layer.shadow.x;
      ctx.shadowOffsetY = layer.shadow.y;
    }

    if (layer.type === "rect") {
      ctx.fillStyle = fill(ctx, layer.fill, layer.width, layer.height);
      ctx.beginPath();
      ctx.roundRect(0, 0, layer.width, layer.height, layer.radius ?? 0);
      ctx.fill();
    } else if (layer.type === "image") {
      const image = images.get(layer.src);
      if (!image) throw new Error(`Missing decoded image: ${layer.src}`);
      if (layer.shadow) {
        // Apply the shadow after cropping and filtering, so it can extend beyond the mask.
        const buffer = surface(Math.ceil(layer.width), Math.ceil(layer.height));
        drawImage(buffer.context, layer, image);
        ctx.drawImage(buffer.image, 0, 0, buffer.image.width, buffer.image.height);
      } else {
        drawImage(ctx, layer, image);
      }
    } else {
      drawText(ctx, layer);
    }
    ctx.restore();
  }
  if (opaque) {
    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, scene.width, scene.height);
    ctx.restore();
  }
}

function drawImage<Image extends { width: number; height: number }>(ctx: Context<Image>, layer: ImageLayer, image: Image): void {
  ctx.beginPath();
  ctx.roundRect(0, 0, layer.width, layer.height, layer.radius ?? 0);
  ctx.clip();
  ctx.filter = imageFilter(layer);
  ctx.drawImage(image, ...imageFrame(layer, image.width, image.height));
}

export function setTextStyle(ctx: Pick<CanvasRenderingContext2D, "font" | "letterSpacing" | "textAlign" | "textBaseline">, layer: TextLayer): void {
  ctx.font = `${layer.size}px ${fontFamily(layer.family)}`;
  ctx.letterSpacing = `${layer.tracking ?? 0}px`;
  ctx.textAlign = layer.align ?? "left";
  ctx.textBaseline = "alphabetic";
}

function drawText<Image>(ctx: Context<Image>, layer: TextLayer): void {
  setTextStyle(ctx, layer);
  ctx.fillStyle = layer.fill;
  const metrics = ctx.measureText("Hg");
  const leading = layer.leading ?? layer.size;
  const baseline = (leading + metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2;
  for (const [i, line] of layer.text.split("\n").entries()) {
    const y = baseline + i * leading;
    if (layer.stroke) {
      ctx.lineJoin = "round";
      ctx.strokeStyle = layer.stroke.color;
      ctx.lineWidth = layer.stroke.width;
      ctx.strokeText(line, 0, y);
    }
    ctx.fillText(line, 0, y);
  }
}
