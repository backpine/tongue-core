import { sourceSeconds, trackAt, type ClipPlan, type FilmPlan, type VideoAsset } from "@tongue-core/film/model";
import { encodeQoi } from "../assets/codecs/qoi.ts";
import { imageOf, imageSize, videoOf, type LoadedAssets } from "../assets/store.ts";
import type { SceneEnv } from "../evaluate/scene-frame.ts";
import type { Picture } from "../evaluate/tree.ts";
import { frameAtSeconds, PLACEHOLDER_SIZE, placeholderFrame, postersOnly, type VideoFrameRequest, type VideoFrameSource } from "../media/video.ts";
import { scaling } from "../paint/geometry.ts";
import { DisplayList } from "../paint/list.ts";
import { Painter, premul, type Resources } from "../paint/paint.ts";
import type { DrawingBackend, RasterBackend } from "../raster/backend.ts";
import { Raster, RasterError } from "../raster/raster.ts";
import { outlineInEm } from "../text/fonts.ts";
import { composeFrame } from "./compose.ts";
import { sizeAtScale, type FrameSize } from "./size.ts";

// Renders any frame of a planned film on its own: compose the tracks → display list → raster.
// Nothing carries over between frames except caches, so frames render in any order, on any number
// of machines, and the same frame is byte-identical wherever it renders.

export interface FrameOptions {
  /** Of the film's size (default 1). */
  readonly scale?: number;
  /** Where video frames come from. Default: posters only. */
  readonly video?: VideoFrameSource;
}

/** An image the raster must hold to draw a frame: `key` says what is in it (a video slot holds one
 *  frame at a time, so its key changes as the video plays). */
export interface ImageUpload {
  readonly key: string;
  readonly qoi: () => Uint8Array;
}

/** A frame as display-list bytes, plus what the raster must have to draw it. */
export interface DrawnFrame {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly glyphs: ReadonlyArray<{ readonly font: number; readonly glyph: number }>;
  readonly images: ReadonlyMap<number, ResourceUpload>;
  /** The video frames the frame shows. */
  readonly videoFrames: ReadonlyArray<VideoFrameRequest>;
}

/** A raster image and the size of the pixels in it (what drawing samples from). */
type ResourceUpload = ImageUpload | { readonly key: string; readonly video: VideoFrameRequest };
type PictureSlot = ResourceUpload & {
  readonly id: number;
  readonly width: number;
  readonly height: number;
}

const IMAGE_KEY = "image:";
/** What an image slot holds once its image is let go. */
const NOTHING = encodeQoi({ width: 1, height: 1, data: new Uint8Array(4) });

export class FilmComposer<B extends DrawingBackend> {
  private readonly imageIds = new Map<string, number>();
  /** What each raster image currently holds. */
  private readonly loaded = new Map<number, string>();
  private surface = { width: 0, height: 0 };

  constructor(readonly plan: FilmPlan, readonly assets: LoadedAssets, readonly backend: B) {}

  /** Surface size at a render scale (always even, for video). */
  sizeAt(scale: number): FrameSize {
    return sizeAtScale(this.plan, scale);
  }

  private idOf(key: string): number {
    let id = this.imageIds.get(key);
    if (id === undefined) {
      id = this.imageIds.size + 1;
      this.imageIds.set(key, id);
    }
    return id;
  }

  /** A video frame's slot: its own pixels when the source has them (at the video's size, or a
   *  proxy's), else the poster, else a placeholder, each with the size of its own pixels. Layout
   *  always uses the video's size, so a scene lays out the same whichever stands in. */
  private videoSlot(asset: VideoAsset, index: number, source: VideoFrameSource, slot: number): PictureSlot {
    const { poster } = videoOf(this.assets, asset);
    const id = this.idOf(`video:${asset.name}#${slot}`);
    if (this.backend.bindVideo) {
      const { width, height } = videoOf(this.assets, asset).info;
      return { id, key: `frame:${index}`, video: { asset, frame: index }, width, height };
    }
    const frame = source.frame(asset, index);
    if (frame) return { id, key: `frame:${index}`, qoi: () => frame, ...imageSize(frame) };
    if (poster) return { id, key: "poster", qoi: () => poster.qoi, width: poster.width, height: poster.height };
    return { id, key: "placeholder", qoi: placeholderFrame, ...PLACEHOLDER_SIZE };
  }

  /** Builds a frame's display list and lists the glyphs, images and video frames it needs. */
  displayList(frame: number, options: FrameOptions = {}): DrawnFrame {
    const { width, height } = this.sizeAt(options.scale ?? 1);
    const source = options.video ?? postersOnly;
    const list = new DisplayList(width, height, premul(this.plan.background));
    const glyphs = new Map<string, { readonly font: number; readonly glyph: number }>();
    const images = new Map<number, ResourceUpload>();
    const videoFrames = new Map<string, VideoFrameRequest>();
    // One raster image per distinct frame of a video in this frame: two clips of one file (either
    // side of a transition, say) show different frames at once.
    const videoSlots = new Map<string, number>();
    const slotIndex = (asset: VideoAsset, frame: number): number => {
      const key = `${asset.name}:${frame}`;
      const known = videoSlots.get(key);
      if (known !== undefined) return known;
      const index = [...videoSlots.keys()].filter((k) => k.startsWith(`${asset.name}:`)).length;
      videoSlots.set(key, index);
      return index;
    };
    const slotOf = (picture: Picture): PictureSlot => {
      if (picture.kind === "image") {
        const image = imageOf(this.assets, picture.asset);
        return { id: this.idOf(`${IMAGE_KEY}${picture.asset.name}`), key: "image", qoi: () => image.qoi, width: image.width, height: image.height };
      }
      videoFrames.set(`${picture.asset.name}:${picture.frame}`, { asset: picture.asset, frame: picture.frame });
      return this.videoSlot(picture.asset, picture.frame, source, slotIndex(picture.asset, picture.frame));
    };
    const res: Resources = {
      imageId: (picture) => {
        const slot = slotOf(picture);
        images.set(slot.id, slot);
        return slot.id;
      },
      imageSize: slotOf,
      useGlyph: (font, glyph) => { glyphs.set(`${font}:${glyph}`, { font, glyph }); },
    };
    const env: SceneEnv = {
      fps: this.plan.fps,
      width: this.plan.width,
      height: this.plan.height,
      fonts: this.assets.fonts,
      imageSize: (picture) => (picture.kind === "image" ? slotOf(picture) : videoOf(this.assets, picture.asset).info),
      videoFrame: (asset, seconds) => {
        const video = this.assets.videos.get(asset);
        return video ? frameAtSeconds(video.info, seconds) : 0;
      },
      soundWindow: 0,
    };
    composeFrame(new Painter(list, res, scaling(width / this.plan.width, height / this.plan.height)), this.plan, frame, env);
    return { bytes: list.finish(), width, height, glyphs: [...glyphs.values()], images, videoFrames: [...videoFrames.values()] };
  }

  /** The frames the film's video clips show at `frame`, from the plan alone (cheap), so a host can
   *  decode them before drawing. A <video> inside a scene is only found while drawing: hosts check
   *  `DrawnFrame.videoFrames`, decode what is missing, and draw again. */
  videoFramesAt(frame: number): ReadonlyArray<VideoFrameRequest> {
    if (this.assets.videos.size === 0) return [];
    const out: Array<VideoFrameRequest> = [];
    const add = (clip: ClipPlan, local: number) => {
      const s = clip.source;
      const video = s.kind === "video" ? this.assets.videos.get(s.asset.name) : undefined;
      if (s.kind === "video" && video) out.push({ asset: s.asset, frame: frameAtSeconds(video.info, sourceSeconds(s, local, this.plan.fps)) });
    };
    for (const track of this.plan.tracks) {
      const state = trackAt(track, frame);
      if (state.kind === "clip") add(state.clip, state.local);
      else if (state.kind === "transition") { add(state.from, state.fromLocal); add(state.to, state.toLocal); }
    }
    return out;
  }

  /** Builds a frame's display list and uploads what it needs; returns the list without drawing it,
   *  for callers that drive the raster themselves (a fused render-to-YUV, say). */
  prepare(frame: number, options: FrameOptions = {}): Uint8Array {
    return this.upload(this.displayList(frame, options));
  }

  /** Uploads what a drawn frame needs to the raster (glyphs, images, video frames); returns its list. */
  upload(out: DrawnFrame): Uint8Array {
    if (this.surface.width !== out.width || this.surface.height !== out.height) {
      this.backend.init(out.width, out.height);
      this.surface = { width: out.width, height: out.height };
    }
    for (const { font, glyph } of out.glyphs) {
      if (this.backend.hasGlyph(font, glyph)) continue;
      const instance = this.assets.fonts.instanceById(font);
      if (instance) this.backend.defineGlyph(font, glyph, outlineInEm(instance, glyph));
    }
    for (const [id, image] of out.images) {
      if (this.loaded.get(id) === image.key && this.backend.hasImage(id)) continue;
      if ("video" in image) {
        if (!this.backend.bindVideo) throw new Error("A device video slot requires a device raster");
        this.backend.bindVideo(id, image.video);
      } else this.backend.loadImage(id, image.qoi());
      this.loaded.set(id, image.key);
    }
    return out.bytes;
  }

  /** Puts an image in the raster now (decoded, mip-mapped), so the first frame that shows it doesn't
   *  wait for that: what a player does with an image as it arrives. */
  preloadImage(name: string): void {
    const image = this.assets.images.get(name);
    if (!image) return;
    const id = this.idOf(`${IMAGE_KEY}${name}`);
    if (this.loaded.get(id) === "image" && this.backend.hasImage(id)) return;
    this.backend.loadImage(id, image.qoi);
    this.loaded.set(id, "image");
  }

  /** Releases the raster's decoded copy when a host evicts a remote image. */
  forgetImage(name: string): void {
    const id = this.imageIds.get(`${IMAGE_KEY}${name}`);
    if (id !== undefined && this.loaded.delete(id)) this.backend.loadImage(id, NOTHING);
  }

  /** Keeps only the images `out` draws in the raster and returns their names. Decoded images are
   *  the raster's biggest cost, so a host with little memory (a Worker) calls this before drawing,
   *  and drops the files of everything else. A later frame that shows one loads it again. */
  keepOnly(out: DrawnFrame): ReadonlyArray<string> {
    const kept: Array<string> = [];
    for (const [key, id] of this.imageIds) {
      if (!key.startsWith(IMAGE_KEY)) continue;
      if (out.images.has(id)) kept.push(key.slice(IMAGE_KEY.length));
      else if (this.loaded.delete(id)) this.backend.loadImage(id, NOTHING); // replacing an image frees it
    }
    return kept;
  }

  /** Renders a frame into the active raster. */
  render(frame: number, options: FrameOptions = {}): void {
    this.draw(this.displayList(frame, options));
  }

  /** Rasterizes a frame already built with displayList(). */
  draw(out: DrawnFrame): void {
    this.backend.render(this.upload(out));
  }

}

export class FilmRenderer extends FilmComposer<RasterBackend> {
  /** A renderer on the given raster backend (the embedded wasm raster by default). */
  static async create(plan: FilmPlan, assets: LoadedAssets, raster?: RasterBackend): Promise<FilmRenderer> {
    return new FilmRenderer(plan, assets, raster ?? (await Raster.create()));
  }

  rgba8(): Uint8Array { return this.backend.rgba8(); }
  yuv420(): Uint8Array { return this.backend.yuv420(); }
  png(): Uint8Array {
    if (!(this.backend instanceof Raster)) throw new RasterError(`PNG output needs the wasm raster, not ${this.backend.name}.`);
    return this.backend.png();
  }
}
