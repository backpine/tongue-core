import { Schema } from "effect";
import type { RenderProfile } from "@tongue-core/sdk";
import { Metrics, type Backend } from "../../packages/renderer/src/video/protocol.ts";
import { backends, packageName } from "../../packages/renderer/src/backends/definitions.ts";

// The same route and counters are required for an installed CLI and an SDK job.
export const Device = Schema.Struct({
  provider: Schema.NonEmptyString, node: Schema.NonEmptyString,
  backendPackage: Schema.Struct({ name: Schema.String, api: Schema.Int, sha256: Schema.NonEmptyString, version: Schema.String }),
  fallbackReason: Schema.optional(Schema.String), preparedBy: Schema.optional(Schema.String),
  hardwareDecode: Schema.optional(Schema.Boolean), preparationRevision: Schema.optional(Schema.String),
  workers: Schema.Array(Metrics),
});

export function validRoute(backend: Backend, device: RenderProfile["device"], frames: number, workers: number) {
  const cpu = backend === "cpu";
  return device !== undefined && device.provider === backends[backend].id && !device.fallbackReason &&
    device.backendPackage?.name === packageName(backend) && /^[a-f0-9]{64}$/.test(device.backendPackage.sha256) &&
    (!device.preparedBy || device.preparedBy === device.provider) &&
    workers > 0 && device.workers.length === workers &&
    device.workers.reduce((total, w) => total + w.encoded, 0) === frames &&
    device.workers.every(w => w.device === device.node && w.driver && !w.retainedSurfaces &&
      (cpu ? w.hostFrames === w.encoded && !w.imports : !w.hostFrames && w.imports > 0 && w.peakSurfaces > 0) &&
      (!device.hardwareDecode || (w.softwareVideoFrames === 0 && w.videoUploads?.length === 0)));
}

export const Measurement = Schema.Struct({
  ok: Schema.Literal(true), frames: Schema.Int, width: Schema.Int, height: Schema.Int, workers: Schema.Int,
  raster: Schema.String, encoder: Schema.String, seconds: Schema.Number,
  profile: Schema.Struct({
    device: Schema.optional(Device),
    stages: Schema.Record(Schema.String, Schema.Number), wall: Schema.Record(Schema.String, Schema.Number),
  }),
});
