import { drawCanvas } from "./canvas.ts";
import { drawHtml } from "./html.ts";
import type { Scene } from "./scene.ts";

export type BrowserInput = {
  scene: Scene;
  images: ReadonlyArray<readonly [string, string]>;
  fonts: ReadonlyArray<readonly [string, string]>;
  mode: "browser-canvas" | "html";
  format: "png" | "jpeg" | "webp";
};

declare global {
  interface Window {
    renderThumbnail: (input: BrowserInput) => Promise<string | undefined>;
  }
}

function surface(width: number, height: number) {
  const image = document.createElement("canvas");
  image.width = width;
  image.height = height;
  const context = image.getContext("2d");
  if (!context) throw new Error("Canvas 2D unavailable");
  return { image, context };
}

window.renderThumbnail = async ({ scene, images: sources, fonts, mode, format }) => {
  document.body.style.margin = "0";
  await Promise.all(fonts.map(async ([family, url]) => {
    const face = new FontFace(family, `url(${url})`);
    document.fonts.add(await face.load());
  }));
  const images = new Map(await Promise.all(sources.map(async ([name, url]) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    return [name, image] satisfies [string, HTMLImageElement];
  })));

  if (mode === "html") {
    const root = document.createElement("main");
    document.body.replaceChildren(root);
    drawHtml(root, scene, images);
    return;
  }

  const { context, image } = surface(scene.width, scene.height);
  drawCanvas<HTMLImageElement | HTMLCanvasElement>(context, scene, images, surface, format === "jpeg");
  return image.toDataURL(`image/${format}`, 0.92);
};
