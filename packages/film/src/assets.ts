// Assets are declared once, as typed references: an `img` takes an ImageAsset, `fontFamily` a
// FontAsset, a clip a VideoAsset. A missing or misspelled asset is a type error, and the renderer
// knows exactly which files a film needs. How a source file becomes something the renderer reads
// (TTF, QOI, WAV, video frames) is the SDK's import step, not this package's concern.

export interface FontAsset {
  readonly kind: "font";
  readonly name: string;
  readonly source: string;
  /** The file `fontStyle: "italic"` uses. */
  readonly italic?: FontAsset;
}

export interface ImageAsset {
  readonly kind: "image";
  readonly name: string;
  readonly source: string;
  /** Longest edge after import, in pixels: photos are downsized to what the film can use. */
  readonly maxSize: number;
}

export interface AudioAsset {
  readonly kind: "audio";
  readonly name: string;
  readonly source: string;
}

export interface VideoAsset {
  readonly kind: "video";
  readonly name: string;
  readonly source: string;
  /** Longest edge of the frames after import, in pixels. */
  readonly maxSize: number;
}

export type Asset = FontAsset | ImageAsset | AudioAsset | VideoAsset;

export class AssetError extends Error {
  override readonly name = "AssetError";
}

// Every asset comes from a constructor below, which registers it. Membership is what lets an
// untyped value (a JSX prop, a JSON field) be narrowed to an asset without trusting its shape. The
// declarations are also a film's default asset list: everything declared while a host loaded the
// film's modules (collectAssets), or everything declared in this process.
const made = new WeakSet<object>();
const declared: Array<Asset> = [];
const collectors = new Set<Array<Asset>>();

function register<T extends Asset>(asset: T): T {
  made.add(asset);
  declared.push(asset);
  for (const c of collectors) c.push(asset);
  return asset;
}

/** One asset per kind and name, in order. Throws AssetError when two share a name but not a file. */
export function uniqueAssets(assets: ReadonlyArray<Asset>): ReadonlyArray<Asset> {
  const out = new Map<string, Asset>();
  for (const asset of assets) {
    const key = `${asset.kind}:${asset.name}`;
    const existing = out.get(key);
    if (existing && existing.source !== asset.source) {
      throw new AssetError(`Two ${asset.kind} assets are both named "${asset.name}" (${existing.source} and ${asset.source}); give one a { name }.`);
    }
    if (!existing) out.set(key, asset);
  }
  return [...out.values()];
}

/** A name from a file path: `assets/Inter.woff2` → `inter`. */
export const nameOf = (source: string): string =>
  (source.split("/").pop() ?? source).replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export interface AssetOptions {
  /** Overrides the name taken from the file name. */
  readonly name?: string;
}

export interface SizedAssetOptions extends AssetOptions {
  readonly maxSize?: number;
}

export interface FontOptions extends AssetOptions {
  /** The family's italic file, used by `fontStyle: "italic"` and `<em>`. */
  readonly italic?: string;
}

export const font = (source: string, options: FontOptions = {}): FontAsset => {
  const name = options.name ?? nameOf(source);
  if (options.italic === undefined) return register({ kind: "font", name, source });
  return register({ kind: "font", name, source, italic: register({ kind: "font", name: `${name}-italic`, source: options.italic }) });
};

export const image = (source: string, options: SizedAssetOptions = {}): ImageAsset =>
  register({ kind: "image", name: options.name ?? nameOf(source), source, maxSize: options.maxSize ?? 1600 });

export const audio = (source: string, options: AssetOptions = {}): AudioAsset =>
  register({ kind: "audio", name: options.name ?? nameOf(source), source });

export const video = (source: string, options: SizedAssetOptions = {}): VideoAsset =>
  register({ kind: "video", name: options.name ?? nameOf(source), source, maxSize: options.maxSize ?? 1920 });

/** Every asset declared in this process so far, in order (one per kind and name). */
export const declaredAssets = (): ReadonlyArray<Asset> => uniqueAssets(declared);

/**
 * Runs `load` (a host importing a film's modules) and returns the assets declared meanwhile: the
 * film's own, even when the process has loaded other films. Modules a previous load already ran
 * don't declare again, so hosts keep each film's list. Loads that overlap share declarations.
 */
export async function collectAssets<T>(load: () => Promise<T>): Promise<{ readonly value: T; readonly assets: ReadonlyArray<Asset> }> {
  const seen: Array<Asset> = [];
  collectors.add(seen);
  try {
    const value = await load();
    return { value, assets: uniqueAssets(seen) };
  } finally {
    collectors.delete(seen);
  }
}

const kindIs = <K extends Asset["kind"]>(v: unknown, kind: K): v is Extract<Asset, { readonly kind: K }> =>
  typeof v === "object" && v !== null && made.has(v) && "kind" in v && v.kind === kind;

export const isAsset = (v: unknown): v is Asset => typeof v === "object" && v !== null && made.has(v);
export const isFontAsset = (v: unknown): v is FontAsset => kindIs(v, "font");
export const isImageAsset = (v: unknown): v is ImageAsset => kindIs(v, "image");
export const isAudioAsset = (v: unknown): v is AudioAsset => kindIs(v, "audio");
export const isVideoAsset = (v: unknown): v is VideoAsset => kindIs(v, "video");
