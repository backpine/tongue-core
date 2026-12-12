// What `tongue studio` says about a local project while it watches it: a rebuild started, one
// finished (and the build to reload), one failed (and why). Over server-sent events, each a JSON
// message, parsed from `unknown`.

export type BuildEvent =
  | { readonly kind: "building" }
  | { readonly kind: "built"; readonly ms: number }
  | { readonly kind: "failed"; readonly message: string };

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

export function parseBuildEvent(data: string): BuildEvent | { readonly kind: "annotations" } | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  switch (value["kind"]) {
    case "annotations": return { kind: "annotations" };
    case "building": return { kind: "building" };
    case "built": return typeof value["ms"] === "number" ? { kind: "built", ms: value["ms"] } : null;
    case "failed": return typeof value["message"] === "string" ? { kind: "failed", message: value["message"] } : null;
    default: return null;
  }
}

/** Listens for build events; returns a function that stops. */
export function onBuildEvents(url: string, listener: (event: BuildEvent) => void, refresh: () => void): () => void {
  const source = new EventSource(url);
  source.onopen = refresh;
  source.onmessage = (e: MessageEvent) => {
    const parsed = typeof e.data === "string" ? parseBuildEvent(e.data) : null;
    if (parsed?.kind === "annotations") refresh();
    else if (parsed) listener(parsed);
  };
  return () => source.close();
}
