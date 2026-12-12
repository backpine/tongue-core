// What the page that serves the studio tells it: where the build is (the same URL shape locally
// and remotely), where the worker script is, where build events come from (a local project), and
// what to call the film. Parsed from `unknown`: the page wrote it, but nothing is trusted.

export interface StudioConfig {
  /** The build's folder: "/build/" from `tongue studio`, or any URL of a build served elsewhere. */
  readonly build: string;
  readonly worker: string;
  /** Server-sent events about rebuilds and annotation changes on a local project, or null. */
  readonly events: string | null;
  readonly title: string;
  /** "local": a project on this machine, rebuilt as it changes; "remote": a build from a URL. */
  readonly mode: "local" | "remote";
}

declare global {
  interface Window {
    TONGUE_STUDIO?: unknown;
  }
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, fallback: string) => (typeof v === "string" && v.length > 0 ? v : fallback);

export function studioConfig(value: unknown, search: string): StudioConfig {
  const c = isRecord(value) ? value : {};
  // ?build=<url> opens another build in the same studio (a remote one, say).
  const fromQuery = new URLSearchParams(search).get("build");
  const build = fromQuery ?? text(c["build"], "/build/");
  return {
    build,
    worker: text(c["worker"], "/worker.js"),
    events: fromQuery ? null : typeof c["events"] === "string" ? c["events"] : null,
    title: text(c["title"], "Untitled film"),
    mode: fromQuery || c["mode"] === "remote" ? "remote" : "local",
  };
}
