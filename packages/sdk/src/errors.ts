import { CompileError, DocError, LayoutError, LoadError, TemplateError, TimelineError } from "@tongue-core/project";
import { Schema } from "effect";
import { MediaFailure } from "@tongue-core/project/media";

// Every way the SDK can fail, as tagged errors with a message an agent (or a person) can act on.
// `exitCodeOf` maps each to the CLI's exit code: 2 when the input is wrong (fix the film or the
// arguments), 3 when the machine is (a missing tool, a device, a crash). Building a film project
// fails with @tongue-core/project's own errors (LayoutError, CompileError…), which are part of SdkError.

/** The film module can't be found, doesn't load, or its timeline doesn't plan. */
export class FilmFailure extends Schema.TaggedError<FilmFailure>()("FilmFailure", {
  film: Schema.String,
  /** "load" (the module threw or isn't there), "film" (not a <Film>, or the timeline is wrong). */
  phase: Schema.Literals(["load", "film"]),
  message: Schema.String,
}) {}

/** An asset couldn't be imported (missing file, unreadable format). */
export class AssetFailure extends Schema.TaggedError<AssetFailure>()("AssetFailure", {
  asset: Schema.String,
  deviceFailure: Schema.optional(Schema.Boolean),
  message: Schema.String,
}) {}

/** A request the SDK can't honor as given (a frame outside the film, a bad range or scale). */
export class InvalidRequest extends Schema.TaggedError<InvalidRequest>()("InvalidRequest", {
  message: Schema.String,
}) {}

/** A tool the SDK runs (ffmpeg, ffprobe) is missing or failed. */
export class ToolFailure extends Schema.TaggedError<ToolFailure>()("ToolFailure", {
  tool: Schema.String,
  exitCode: Schema.Int,
  message: Schema.String,
}) {}

/** A raster or encoder backend that was asked for isn't available on this machine. */
export class BackendUnavailable extends Schema.TaggedError<BackendUnavailable>()("BackendUnavailable", {
  backend: Schema.String,
  message: Schema.String,
}) {}

/** A frame failed to render, or a render worker died. */
export class RenderFailure extends Schema.TaggedError<RenderFailure>()("RenderFailure", {
  message: Schema.String,
}) {}

/** A sound processor failed, or gave back audio that would break the film's sync (another rate, other
 *  channels, another length) or isn't audio (a sample that isn't a finite number). */
export class ProcessorFailure extends Schema.TaggedError<ProcessorFailure>()("ProcessorFailure", {
  /** The processor's key. */
  processor: Schema.String,
  /** What it was processing: "track voiceover", "master"… */
  stem: Schema.String,
  message: Schema.String,
}) {}

export const SdkError = Schema.Union([
  FilmFailure, AssetFailure, InvalidRequest, ToolFailure, BackendUnavailable, RenderFailure, ProcessorFailure, MediaFailure,
  LayoutError, CompileError, LoadError, TimelineError, DocError, TemplateError,
]);
export type SdkError = typeof SdkError.Type;
export const isSdkError = Schema.is(SdkError);

/** Exhaustive: a new error without a case is a compile error. */
export function exitCodeOf(error: SdkError): number {
  switch (error._tag) {
    case "FilmFailure":
    case "MediaFailure":
    case "AssetFailure":
    case "InvalidRequest":
    case "LayoutError":
    case "CompileError":
    case "LoadError":
    case "TimelineError":
    case "DocError":
    case "TemplateError":
      return 2;
    case "ToolFailure":
    case "BackendUnavailable":
    case "RenderFailure":
    case "ProcessorFailure":
      return 3;
  }
}

/** The message of anything thrown. */
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
