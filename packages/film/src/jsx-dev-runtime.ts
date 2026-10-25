import { jsx } from "./jsx-runtime.ts";
import { setOrigin, type Node } from "./markup/node.ts";

// Development builds call jsxDEV: the same as jsx, plus where the element was written, which the
// timeline keeps so a clip in film.json can point at its line in film.tsx.
export { Fragment, jsx, jsxs, type JSX } from "./jsx-runtime.ts";

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null;

/** `{ fileName, lineNumber }` as compilers pass it (Bun, sucrase, esbuild), or null. */
function originFrom(source: unknown): { readonly file: string; readonly line: number } | null {
  if (!isRecord(source)) return null;
  const file = source["fileName"], line = source["lineNumber"];
  return typeof file === "string" && file.length > 0 && typeof line === "number" && Number.isInteger(line) && line > 0 ? { file, line } : null;
}

export function jsxDEV(type: unknown, props: unknown, _key?: unknown, _isStaticChildren?: unknown, source?: unknown): Node {
  const n = jsx(type, props);
  const origin = originFrom(source);
  if (origin) setOrigin(n, origin);
  return n;
}
