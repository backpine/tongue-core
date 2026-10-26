// @tongue-core/project: film projects. Their shape, building one into film.json and a bundle per
// scene, film.json's schema and checks, running a build, and templates to start from. The entry
// points split it by what a host needs: /doc (film.json, light enough for any UI), /build (the
// compiler), /load (running a build), /template.

export * from "./doc/index.ts";
export * from "./build/index.ts";
export * from "./load/index.ts";
export * from "./template/index.ts";
export { LayoutError, CompileError, LoadError, TimelineError, DocError, TemplateError, ProjectError, isProjectError, type Problem } from "./errors.ts";
export { sha256 } from "./hash.ts";
