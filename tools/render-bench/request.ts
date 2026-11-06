import type { EncoderName, EncoderSettings, RasterName } from "../../packages/sdk/src/index.ts";
import { isEncoderName, isRasterName } from "../../packages/sdk/src/index.ts";

// What the bench asks a render child to do: a film, a range, the machine setup, an output. It
// crosses into the child as JSON, so it is parsed back from `unknown` there.

export interface RenderRequest {
  readonly film: string;
  readonly sources: Readonly<Record<string, string>>;
  readonly out: string;
  readonly from: number;
  readonly to: number;
  readonly scale: number;
  readonly workers: number;
  readonly raster: RasterName;
  readonly encoder: EncoderName;
  readonly settings: Partial<EncoderSettings>;
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

function field<T>(r: Readonly<Record<string, unknown>>, key: string, is: (v: unknown) => v is T): T {
  const v = r[key];
  if (!is(v)) throw new Error(`render request: "${key}" is missing or the wrong type`);
  return v;
}
const isString = (v: unknown): v is string => typeof v === "string";
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function parseRequest(text: string): RenderRequest {
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw)) throw new Error("render request: not a JSON object");
  const raster = field(raw, "raster", isString);
  const encoder = field(raw, "encoder", isString);
  if (!isRasterName(raster)) throw new Error(`render request: unknown raster "${raster}"`);
  if (!isEncoderName(encoder)) throw new Error(`render request: unknown encoder "${encoder}"`);
  const sources: Record<string, string> = {};
  for (const [k, v] of Object.entries(field(raw, "sources", isRecord))) if (typeof v === "string") sources[k] = v;
  const rawSettings = field(raw, "settings", isRecord);
  const settings: { -readonly [K in keyof EncoderSettings]?: EncoderSettings[K] } = {};
  if (typeof rawSettings["preset"] === "string") settings.preset = rawSettings["preset"];
  if (typeof rawSettings["crf"] === "number") settings.crf = rawSettings["crf"];
  if (typeof rawSettings["qp"] === "number") settings.qp = rawSettings["qp"];
  if (typeof rawSettings["threads"] === "number") settings.threads = rawSettings["threads"];
  return {
    film: field(raw, "film", isString), sources, out: field(raw, "out", isString),
    from: field(raw, "from", isNumber), to: field(raw, "to", isNumber), scale: field(raw, "scale", isNumber), workers: field(raw, "workers", isNumber),
    raster, encoder, settings,
  };
}
