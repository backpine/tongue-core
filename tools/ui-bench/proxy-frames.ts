// Video frames from a build's proxies in Bun, decoded the way the player decodes them: H.264 to
// I420 (ffmpeg here, WebCodecs there; both bit-exact), handed to the raster as YUV images (it
// converts them with integer arithmetic). What the checks compare the browser's video frames with.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { VideoAsset } from "@tongue-core/film";
import { unpackAlphaProxy } from "../../packages/ui/src/player/video.ts";
import { encodeYuvImage, packedPlanes, parseProxyInfo, videoInfoPath, videoProxyPath, yuvSize, type ProxyInfo, type VideoFrameRequest, type VideoFrameSource } from "@tongue-core/engine";

export class ProxyFrames implements VideoFrameSource {
  private readonly proxies = new Map<string, ProxyInfo | null>();
  private readonly segments = new Map<string, ReadonlyArray<Uint8Array>>();
  private readonly frames = new Map<string, Uint8Array>();

  /** `assets`: the build's assets folder. */
  constructor(private readonly assets: string) {}

  frame(asset: VideoAsset, index: number): Uint8Array | null {
    return this.frames.get(`${asset.name}:${index}`) ?? null;
  }

  /** Decodes the frames a film frame needs (call before drawing it). */
  prefetch(requests: ReadonlyArray<VideoFrameRequest>): void {
    for (const r of requests) {
      const key = `${r.asset.name}:${r.frame}`;
      if (this.frames.has(key)) continue;
      const proxy = this.proxy(r.asset);
      if (!proxy) continue;
      const last = proxy.segments[proxy.segments.length - 1];
      const index = Math.max(0, Math.min((last ? last.first + last.frames : 1) - 1, r.frame));
      const k = proxy.segments.findIndex((s) => index >= s.first && index < s.first + s.frames);
      const segment = proxy.segments[k];
      if (!segment) continue;
      const yuv = this.decoded(r.asset, k, proxy)[index - segment.first];
      if (!yuv) continue;
      const image = proxy.alphaLayout === "below"
        ? unpackAlphaProxy("I420", proxy.width, proxy.height / 2, yuv).image
        : encodeYuvImage({ format: "I420", width: proxy.width, height: proxy.height, data: yuv, planes: packedPlanes("I420", proxy.width, proxy.height) });
      this.frames.set(key, image);
    }
  }

  private proxy(asset: VideoAsset): ProxyInfo | null {
    if (!this.proxies.has(asset.name)) this.proxies.set(asset.name, parseProxyInfo(new Uint8Array(readFileSync(join(this.assets, videoInfoPath(asset))))));
    return this.proxies.get(asset.name) ?? null;
  }

  /** Every frame of one segment, as packed I420. */
  private decoded(asset: VideoAsset, k: number, proxy: ProxyInfo): ReadonlyArray<Uint8Array> {
    const key = `${asset.name}:${k}`;
    const known = this.segments.get(key);
    if (known) return known;
    const r = Bun.spawnSync(["ffmpeg", "-v", "error", "-i", join(this.assets, videoProxyPath(asset, k)), "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"], { stdout: "pipe", stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(`ffmpeg couldn't decode ${videoProxyPath(asset, k)}: ${new TextDecoder().decode(r.stderr)}`);
    const size = yuvSize(proxy.width, proxy.height);
    const out: Array<Uint8Array> = [];
    for (let at = 0; at + size <= r.stdout.length; at += size) out.push(r.stdout.subarray(at, at + size));
    this.segments.set(key, out);
    return out;
  }
}
