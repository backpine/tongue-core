// The studio's page: what `tongue studio` (or any static host) serves at its root. The config is
// inlined as JSON, with "<" escaped so nothing in a title can end the script.

export interface PageOptions {
  readonly title: string;
  readonly build: string;
  readonly worker: string;
  readonly events: string | null;
  readonly mode: "local" | "remote";
  /** The bundled app and its stylesheet. */
  readonly script: string;
  readonly stylesheet: string;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function studioPage(o: PageOptions): string {
  const config = JSON.stringify({ title: o.title, build: o.build, worker: o.worker, events: o.events, mode: o.mode }).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(o.title)} · Tongue Studio</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23f4739b'/%3E%3Cpath d='M9 12h14M16 12v11' stroke='%230a0a0a' stroke-width='3.2' stroke-linecap='round'/%3E%3C/svg%3E">
<link rel="stylesheet" href="${escapeHtml(o.stylesheet)}">
</head><body><div id="studio"></div>
<script>window.TONGUE_STUDIO = ${config};</script>
<script type="module" src="${escapeHtml(o.script)}"></script></body></html>`;
}
