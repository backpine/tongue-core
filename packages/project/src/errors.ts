import { Schema } from "effect";

// Every way building a project or reading film.json can fail, as tagged errors whose message says
// what to change. Each names the file (and line) when there is one, so an agent goes straight to it.

const Problem = Schema.Struct({ file: Schema.NullOr(Schema.String), message: Schema.String });
export type Problem = typeof Problem.Type;

/** The project isn't in the shape a film project has (missing files, code in the wrong place,
 *  imports that can't be followed). Lists every problem at once. */
export class LayoutError extends Schema.TaggedError<LayoutError>()("LayoutError", {
  problems: Schema.Array(Problem),
  message: Schema.String,
}) {}

/** A file doesn't compile (TypeScript or JSX syntax, invalid JSON). */
export class CompileError extends Schema.TaggedError<CompileError>()("CompileError", {
  file: Schema.String,
  line: Schema.NullOr(Schema.Int),
  message: Schema.String,
}) {}

/** A module threw while it loaded, or a bundle didn't give what it should (a scene, a film). */
export class LoadError extends Schema.TaggedError<LoadError>()("LoadError", {
  file: Schema.NullOr(Schema.String),
  message: Schema.String,
}) {}

/** The timeline doesn't plan, or uses something film.json can't hold yet (inline clips,
 *  narration, eases given as functions). */
export class TimelineError extends Schema.TaggedError<TimelineError>()("TimelineError", {
  clip: Schema.NullOr(Schema.String),
  message: Schema.String,
}) {}

/** film.json (or build.json) isn't a document this version reads, or doesn't hold together. */
export class DocError extends Schema.TaggedError<DocError>()("DocError", {
  problems: Schema.Array(Schema.Struct({ path: Schema.String, message: Schema.String })),
  message: Schema.String,
}) {}

/** A template can't be read or isn't a complete project. */
export class TemplateError extends Schema.TaggedError<TemplateError>()("TemplateError", {
  template: Schema.String,
  message: Schema.String,
}) {}

export const ProjectError = Schema.Union([LayoutError, CompileError, LoadError, TimelineError, DocError, TemplateError]);
export type ProjectError = typeof ProjectError.Type;
export const isProjectError = Schema.is(ProjectError);

/** The message of anything thrown. */
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
