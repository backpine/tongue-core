import { Schema } from "effect";
import { MEDIA_PROTOCOL } from "../index.ts";

// The renderer package negotiates this independently from the SDK worker protocol.
const source = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("module"), film: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("build"), dir: Schema.String, manifest: Schema.String }),
]);
export const Codec = Schema.Literals(["h264", "hevc"]);
export type Codec = typeof Codec.Type;
export const BACKEND_API = 1;
export const MAX_SURFACE_MIB = 2048;
export const Backend = Schema.Literals(["cpu", "amd", "nvidia", "apple"]);
export type Backend = typeof Backend.Type;
const shared = {
  hardwareDecode: Schema.optional(Schema.Boolean),
  backend: Backend, capabilities: Schema.optional(Schema.Int),
  protocol: Schema.Literal(MEDIA_PROTOCOL), device: Schema.String, budgetMiB: Schema.Int,
  width: Schema.Int, height: Schema.Int, out: Schema.String, codec: Codec,
};
export const VideoJob = Schema.Struct({
  gpuTiming: Schema.optional(Schema.Boolean),
  appleH264Bps: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2147483647 }))),
  ...shared, kind: Schema.Literal("export"), source, assetsDir: Schema.String,
  inputs: Schema.Record(Schema.String, Schema.String),
  fps: Schema.Int, raster: Schema.Literals(["gpu", "native", "wasm"]),
  preset: Schema.String, gop: Schema.Int, threads: Schema.Int,
  scale: Schema.Number, from: Schema.Int, to: Schema.Int, qp: Schema.Int,
});
export type VideoJob = typeof VideoJob.Type;
export const PreviewJob = Schema.Struct({
  ...shared, kind: Schema.Literals(["poster", "proxy", "probe"]), file: Schema.String,
  fps: Schema.optional(Schema.Int), alpha: Schema.Boolean, frame: Schema.Int, segment: Schema.Int,
});
export type PreviewJob = typeof PreviewJob.Type;
export const Job = Schema.Union([VideoJob, PreviewJob]);
export type Job = typeof Job.Type;
export const prefix = "tongue-video ";
const counter = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const axis = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
export const EncodeLimit = Schema.Struct({
  width: axis, height: axis, minWidth: Schema.optional(axis), minHeight: Schema.optional(axis),
});
export type EncodeLimit = typeof EncodeLimit.Type;
export const Metrics = Schema.Struct({
  encodeLimit: Schema.optional(EncodeLimit), vp9Limit: Schema.optional(EncodeLimit),
  softwareVideoFrames: Schema.optional(counter),
  videoUploads: Schema.optional(Schema.Array(Schema.Struct({ reason: Schema.String, frames: counter }))),
  timing: Schema.optional(Schema.Struct({
    draw: Schema.NullOr(Schema.Number), convert: Schema.NullOr(Schema.Number), wait: Schema.NullOr(Schema.Number),
    submit: Schema.NullOr(Schema.Number), drain: Schema.NullOr(Schema.Number),
  })),
  driver: Schema.String, device: Schema.String, decoded: counter, encoded: counter, hostFrames: counter,
  retainedSurfaces: counter, peakSurfaces: counter, surfaces: counter, imports: counter, waits: counter,
  peakSurfaceKiB: counter, peakVramKiB: counter, peakGttKiB: counter, maxRssKiB: counter, alphaFrames: counter, seeks: counter, hits: counter,
  cpuVp9Frames: Schema.optional(counter),
  holds: counter, skipped: counter, starts: counter,
});
export type Metrics = typeof Metrics.Type;
export const Result = Schema.Struct({
  metrics: Metrics, stages: Schema.Struct({
    compose: Schema.Number, decode: Schema.Number, upload: Schema.Number,
    raster: Schema.Number, encode: Schema.Number, finish: Schema.Number,
  }),
});
export type Result = typeof Result.Type;
export const Report = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("progress"), frames: counter }),
  Schema.Struct({ kind: Schema.Literal("done"), result: Result }),
]);
export type Report = typeof Report.Type;
