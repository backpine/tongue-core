import { Schema } from "effect";
import type { RenderProfile } from "@tongue-core/sdk";
import { MAX_SURFACE_MIB, Metrics, type Backend } from "../../packages/renderer/src/video/protocol.ts";
import { backends, packageName } from "../../packages/renderer/src/backends/definitions.ts";

// The same route and counters are required for an installed CLI and an SDK job.
export const Device = Schema.Struct({
  provider: Schema.NonEmptyString, node: Schema.NonEmptyString,
  backendPackage: Schema.Struct({ name: Schema.String, api: Schema.Int, sha256: Schema.NonEmptyString, version: Schema.String }),
  fallbackReason: Schema.optional(Schema.String), preparedBy: Schema.NonEmptyString,
  hardwareDecode: Schema.Boolean, preparationRevision: Schema.NonEmptyString,
  surfaceBudgetMiB: Schema.Int,
  workers: Schema.Array(Metrics),
});

export function validRoute(backend: Backend, device: RenderProfile["device"], frames: number, workers: number) {
  const definition = backends[backend];
  const cpu = definition.kind === "cpu";
  const budget = device?.surfaceBudgetMiB;
  return device !== undefined && device.provider === definition.id && device.fallbackReason === undefined &&
    device.backendPackage?.name === packageName(backend) && /^[a-f0-9]{64}$/.test(device.backendPackage.sha256) &&
    device.preparedBy === device.provider && !!device.preparationRevision &&
    budget !== undefined && Number.isInteger(budget) && budget > 0 && budget <= MAX_SURFACE_MIB &&
    workers > 0 && workers <= Math.min(frames, definition.maxWorkers) && device.workers.length === workers &&
    device.workers.every((w, i) => w.device === device.node && w.driver && !w.retainedSurfaces &&
      w.encoded === Math.floor((i + 1) * frames / workers) - Math.floor(i * frames / workers) &&
      w.peakSurfaceKiB <= budget * 1024 &&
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
