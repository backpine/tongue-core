import { join } from "node:path";
import page from "./index.html";

const port = Number(process.env["THUMB_EDITOR_PORT"] ?? 4387);
const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  development: false,
  routes: { "/": page },
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const match = /^\/media\/(assets|fonts)\/([a-zA-Z0-9][a-zA-Z0-9_.-]*\.(?:webp|png|ttf|woff2))$/.exec(path);
    if (request.method !== "GET" || !match?.[1] || !match[2]) return new Response("Not found", { status: 404 });
    const asset = Bun.file(join(import.meta.dir, "../examples", match[1], match[2]));
    return await asset.exists()
      ? new Response(asset, { headers: { "cache-control": "public, max-age=3600" } })
      : new Response("Not found", { status: 404 });
  },
});
console.log(`Thumbnail Studio ready at ${server.url.href}`);
