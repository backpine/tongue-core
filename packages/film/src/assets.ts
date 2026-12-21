// Assets are declared once, as typed references: an `img` takes an ImageAsset, `fontFamily` a
// FontAsset, a clip a VideoAsset. A missing or misspelled asset is a type error, and the renderer
// knows exactly which files a film needs. How a source file becomes something the renderer reads
// (TTF, QOI, WAV, video frames) is the SDK's import step, not this package's concern.
import { isDrawing } from "./time/now.ts";

export interface AssetSourceOptions {
  /** SHA-256 of an immutable source. Allows offline reuse and verifies every first download. */
  readonly sha256?: string;
  /** A prepared-media manifest hosted by the application. */
  readonly prepared?: string;
}

export interface FontAsset extends AssetSourceOptions {
  readonly kind: "font";
  readonly name: string;
  readonly source: string;
  /** The file `fontStyle: "italic"` uses. */
  readonly italic?: FontAsset;
}

export interface ImageAsset extends AssetSourceOptions {
  readonly kind: "image";
  readonly name: string;
  readonly source: string;
  /** Longest edge after import, in pixels: photos are downsized to what the film can use. */
  readonly maxSize: number;
}

export interface AudioAsset extends AssetSourceOptions {
  readonly kind: "audio";
  readonly name: string;
  readonly source: string;
}

export interface VideoAsset extends AssetSourceOptions {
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
const synchronousCollectors: Array<Array<Asset>> = [];

function register<T extends Asset>(asset: T): T {
  if (isDrawing()) throw new AssetError(`Declare ${asset.kind} "${asset.name}" at module scope, before rendering, so the build can index every asset.`);
  made.add(asset);
  if (synchronousCollectors.length > 0) for (const collector of synchronousCollectors) collector.push(asset);
  else if (collectors.size > 0) for (const collector of collectors) collector.push(asset);
  else declared.push(asset);
  return asset;
}

/** One asset per kind and name, in order. Throws AssetError when two share a name but not a file. */
export function uniqueAssets(assets: ReadonlyArray<Asset>): ReadonlyArray<Asset> {
  const out = new Map<string, Asset>();
  for (const asset of assets) {
    const key = `${asset.kind}:${asset.name}`;
    const existing = out.get(key);
    if (existing && (existing.source !== asset.source || existing.sha256 !== asset.sha256 || existing.prepared !== asset.prepared || ("maxSize" in existing && "maxSize" in asset && existing.maxSize !== asset.maxSize))) {
      throw new AssetError(`Two ${asset.kind} assets are both named "${asset.name}" (${existing.source} and ${asset.source}); give one a { name }.`);
    }
    if (!existing) out.set(key, asset);
  }
  return [...out.values()];
}

/** A name from a file path: `assets/Inter.woff2` → `inter`. */
export const nameOf = (source: string): string =>
  (source.split(/[?#]/)[0]?.split(/[/\\]/).pop() ?? source).replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export interface AssetOptions extends AssetSourceOptions {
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
  validateSource(source, options);
  const name = options.name ?? nameOf(source);
  if (options.italic === undefined) return register({ kind: "font", name, source, ...sourceOptions(options) });
  validateSource(options.italic, { name: `${name}-italic` });
  return register({ kind: "font", name, source, ...sourceOptions(options), italic: register({ kind: "font", name: `${name}-italic`, source: options.italic }) });
};

export const image = (source: string, options: SizedAssetOptions = {}): ImageAsset => {
  validateSource(source, options);
  return register({ kind: "image", name: options.name ?? nameOf(source), source, maxSize: options.maxSize ?? 1600, ...sourceOptions(options) });
};

export const audio = (source: string, options: AssetOptions = {}): AudioAsset => {
  validateSource(source, options);
  return register({ kind: "audio", name: options.name ?? nameOf(source), source, ...sourceOptions(options) });
};

export const video = (source: string, options: SizedAssetOptions = {}): VideoAsset => {
  validateSource(source, options);
  return register({ kind: "video", name: options.name ?? nameOf(source), source, maxSize: options.maxSize ?? 1920, ...sourceOptions(options) });
};

function sourceOptions(options: AssetSourceOptions): AssetSourceOptions {
  return { ...(options.sha256 === undefined ? {} : { sha256: options.sha256 }), ...(options.prepared === undefined ? {} : { prepared: options.prepared }) };
}

function validateSource(source: string, options: AssetOptions): void {
  const name = options.name ?? nameOf(source);
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name)) throw new AssetError("An asset name uses letters, digits, hyphens or underscores; pass { name } for a URL without a file name.");
  if (source.length === 0) throw new AssetError("An asset needs a file path or an HTTP(S) URL.");
  if (options.sha256 !== undefined && !/^[0-9a-f]{64}$/.test(options.sha256)) throw new AssetError("An asset's sha256 must be 64 lowercase hexadecimal digits.");
  if (/^[a-z][a-z0-9+.-]*:/i.test(source) && !/^https?:\/\//i.test(source) && !/^[a-z]:[/\\]/i.test(source)) throw new AssetError("Remote assets use HTTP(S) URLs.");
  if (/^https?:\/\//i.test(source)) {
    let url: URL;
    try { url = new URL(source); }
    catch { throw new AssetError("An asset needs a valid HTTP(S) URL."); }
    if (url.username || url.password) throw new AssetError("Use the host's media request hook for authentication, rather than embedded URL credentials.");
  }
}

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

/** Synchronous bundle linking and document assembly never overlap another host's declarations. */
export function collectAssetsSync<T>(load: () => T): { readonly value: T; readonly assets: ReadonlyArray<Asset> } {
  const seen: Array<Asset> = [];
  synchronousCollectors.push(seen);
  try { return { value: load(), assets: uniqueAssets(seen) }; }
  finally { synchronousCollectors.pop(); }
}

const kindIs = <K extends Asset["kind"]>(v: unknown, kind: K): v is Extract<Asset, { readonly kind: K }> =>
  typeof v === "object" && v !== null && made.has(v) && "kind" in v && v.kind === kind;

export const isAsset = (v: unknown): v is Asset => typeof v === "object" && v !== null && made.has(v);
export const isFontAsset = (v: unknown): v is FontAsset => kindIs(v, "font");
export const isImageAsset = (v: unknown): v is ImageAsset => kindIs(v, "image");
export const isAudioAsset = (v: unknown): v is AudioAsset => kindIs(v, "audio");
export const isVideoAsset = (v: unknown): v is VideoAsset => kindIs(v, "video");
