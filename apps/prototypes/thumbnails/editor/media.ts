import { useEffect, useMemo, useState } from "react";
import { drawCanvas } from "../src/canvas.ts";
import type { Layer, Scene } from "../src/scene.ts";
import type { AssetPaths } from "./state.ts";

type Asset = File | string;
export type Media = {
  readonly images: ReadonlyMap<string, HTMLImageElement>;
  readonly fonts: ReadonlyMap<string, string>;
  readonly problems: readonly string[];
};
const initial: Media = { images: new Map(), fonts: new Map(), problems: [] };

export function normalizePath(path: string) {
  const parts: string[] = [];
  for (const segment of path.replaceAll("\\", "/").split("/")) {
    if (segment === "..") parts.pop();
    else if (segment && segment !== ".") parts.push(segment);
  }
  return parts.join("/");
}

function resolveAsset(path: string, files: ReadonlyMap<string, File>, scenePath?: string): Asset {
  const directory = scenePath?.slice(0, scenePath.lastIndexOf("/") + 1) ?? "";
  const fromScene = files.get(normalizePath(directory + path)) ?? files.get(normalizePath(path));
  if (fromScene) return fromScene;
  const bundled = /(?:^|\/)(assets|fonts)\/([A-Za-z0-9][A-Za-z0-9_.-]*)$/.exec(path);
  if (bundled?.[1] && bundled[2]) return `/media/${bundled[1]}/${bundled[2]}`;
  throw new Error(`Asset unavailable: ${path}`);
}

class Cache {
  private images = new Map<Asset, Promise<HTMLImageElement>>();
  private fonts = new Map<Asset, Promise<FontFace>>();
  private next = 0;
  private disposed = false;

  image(asset: Asset) {
    const current = this.images.get(asset);
    if (current) return current;
    const image = new Image();
    const url = typeof asset === "string" ? asset : URL.createObjectURL(asset);
    image.src = url;
    const decode = image.decode().then(() => image).finally(() => {
      if (asset instanceof File) URL.revokeObjectURL(url);
    });
    this.images.set(asset, decode);
    return decode;
  }

  font(asset: Asset) {
    const current = this.fonts.get(asset);
    if (current) return current;
    const name = `ThumbnailStudioFont${++this.next}`;
    const load = async () => {
      const source = typeof asset === "string" ? `url(${asset})` : await asset.arrayBuffer();
      const face = await new FontFace(name, source).load();
      if (!this.disposed) document.fonts.add(face);
      return face;
    };
    const result = load();
    this.fonts.set(asset, result);
    return result;
  }

  dispose() {
    this.disposed = true;
    for (const font of this.fonts.values()) void font.then((face) => document.fonts.delete(face), () => {});
    this.images.clear();
    this.fonts.clear();
  }
}

export function useMedia(paths: AssetPaths, files: ReadonlyMap<string, File>, scenePath?: string) {
  const [cache] = useState(() => new Cache());
  const key = useMemo(() => ({ paths, files, scenePath }), [paths, files, scenePath]);
  const [state, setState] = useState<{ key: typeof key; media: Media }>();
  useEffect(() => () => cache.dispose(), [cache]);
  useEffect(() => {
    let canceled = false;
    const media: { images: Map<string, HTMLImageElement>; fonts: Map<string, string>; problems: string[] } =
      { images: new Map(), fonts: new Map(), problems: [] };
    const get = (path: string) => resolveAsset(path, key.files, key.scenePath);
    const record = async <T,>(path: string, put: (value: T) => void, load: () => Promise<T>) => {
      try {
        put(await load());
      } catch {
        media.problems.push(path);
      }
    };
    const tasks = [
      ...key.paths.images.map((path) => record(path, (image) => media.images.set(path, image), () => cache.image(get(path)))),
      ...key.paths.fonts.map(([name, path]) => record(path, (face) => media.fonts.set(name, face.family), () => cache.font(get(path)))),
    ];
    void Promise.all(tasks).then(() => { if (!canceled) setState({ key, media }); });
    return () => { canceled = true; };
  }, [cache, key]);
  return { media: state?.key === key ? state.media : initial, loading: state?.key !== key };
}

export function browserLayer(layer: Layer, media: Media): Layer {
  if (layer.type !== "text") return layer;
  const family = media.fonts.get(layer.family);
  return family ? { ...layer, family } : layer;
}

function surface(width: number, height: number) {
  const image = document.createElement("canvas");
  image.width = width;
  image.height = height;
  const context = image.getContext("2d");
  if (!context) throw new Error("Canvas 2D unavailable");
  return { image, context };
}

export function paintScene(canvas: HTMLCanvasElement, scene: Scene, media: Media) {
  if (canvas.width !== scene.width) canvas.width = scene.width;
  if (canvas.height !== scene.height) canvas.height = scene.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D unavailable");
  context.clearRect(0, 0, scene.width, scene.height);
  const layers = scene.layers.filter((layer) => layer.type !== "image" || media.images.has(layer.src))
    .map((layer) => browserLayer(layer, media));
  drawCanvas<HTMLImageElement | HTMLCanvasElement>(context, { ...scene, layers }, media.images, surface);
}

export function downloadScene(scene: Scene, media: Media, title: string) {
  const canvas = document.createElement("canvas");
  paintScene(canvas, scene, media);
  const png = canvas.toDataURL("image/png");
  if (!png.startsWith("data:image/png;base64,")) throw new Error("PNG export failed");
  const anchor = document.createElement("a");
  anchor.href = png;
  anchor.download = (title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "thumbnail") + ".png";
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}
