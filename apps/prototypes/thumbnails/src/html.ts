import { fontFamily, imageFilter } from "./canvas.ts";
import type { Paint, Scene } from "./scene.ts";

const px = (value: number) => `${value}px`;

function cssPaint(paint: Paint, width: number, height: number): string {
  if (typeof paint === "string") return paint;
  const x = (paint.to[0] - paint.from[0]) * width;
  const y = (paint.to[1] - paint.from[1]) * height;
  const distance = Math.hypot(x, y);
  const dx = x / distance, dy = y / distance;
  const length = Math.abs(dx * width) + Math.abs(dy * height);
  const start = (paint.from[0] - 0.5) * width * dx + (paint.from[1] - 0.5) * height * dy + length / 2;
  const angle = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
  return `linear-gradient(${angle}deg in srgb, ${paint.stops.map(([offset, color]) => `${color} ${px(start + offset * distance)}`).join(", ")})`;
}

export function drawHtml(root: HTMLElement, scene: Scene, images: ReadonlyMap<string, HTMLImageElement>): void {
  Object.assign(root.style, {
    position: "relative", overflow: "hidden", isolation: "isolate",
    width: px(scene.width), height: px(scene.height), background: scene.background ?? "transparent",
  });

  for (const layer of scene.layers) {
    const element = document.createElement("div");
    Object.assign(element.style, {
      position: "absolute", left: px(layer.x), top: px(layer.y),
      opacity: String(layer.opacity ?? 1), mixBlendMode: layer.blend ?? "normal",
      transform: layer.rotate ? `rotate(${layer.rotate}deg)` : "",
    });
    if (layer.shadow) {
      const { x, y, blur, color } = layer.shadow;
      element.style.filter = `drop-shadow(${px(x)} ${px(y)} ${px(blur / 2)} ${color})`;
    }

    if (layer.type === "text") {
      element.style.transformOrigin = "top left";
      const text = document.createElement("div");
      Object.assign(text.style, {
        fontFamily: fontFamily(layer.family), fontSize: px(layer.size),
        lineHeight: px(layer.leading ?? layer.size), color: layer.fill,
        letterSpacing: px(layer.tracking ?? 0), whiteSpace: "pre",
        textAlign: layer.align ?? "left",
        transform: layer.align === "center" ? "translateX(-50%)" : layer.align === "right" ? "translateX(-100%)" : "",
      });
      if (layer.stroke) {
        text.style.webkitTextStroke = `${px(layer.stroke.width)} ${layer.stroke.color}`;
        text.style.paintOrder = "stroke fill";
      }
      text.textContent = layer.text;
      element.append(text);
    } else {
      Object.assign(element.style, {
        width: px(layer.width), height: px(layer.height), borderRadius: px(layer.radius ?? 0),
      });
      if (layer.type === "rect") {
        element.style.background = cssPaint(layer.fill, layer.width, layer.height);
      } else {
        const image = images.get(layer.src);
        if (!image) throw new Error(`Missing decoded image: ${layer.src}`);
        const [x, y] = layer.focal ?? [0.5, 0.5];
        const img = document.createElement("img");
        img.src = image.src;
        Object.assign(img.style, {
          display: "block", width: "100%", height: "100%", objectFit: layer.fit === "stretch" ? "fill" : layer.fit ?? "cover",
          objectPosition: `${x * 100}% ${y * 100}%`, filter: imageFilter(layer),
        });
        element.style.overflow = "hidden";
        element.append(img);
      }
    }
    root.append(element);
  }
}
