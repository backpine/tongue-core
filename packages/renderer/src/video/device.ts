import type { LoadedAssets, DrawingBackend } from "@tongue-core/engine";
import type { Metrics, PreviewJob, VideoJob } from "./protocol.ts";

export interface VideoSession extends DrawingBackend {
  readonly decodeMs: number;
  beginFrame(images: ReadonlyMap<number, unknown>): void;
  encode(): void;
  finish(): void;
}
export interface VideoDevice {
  preview(job: PreviewJob): Uint8Array | undefined;
  start(job: VideoJob, assets: LoadedAssets): VideoSession;
  metrics(): Metrics;
  close(): void;
}
